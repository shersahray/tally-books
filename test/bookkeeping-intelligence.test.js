'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const B = require('../public/bookkeeping-intelligence');
const accts = [{id:'bank',name:'Bank',detail:'bank'},{id:'ar',name:'AR',detail:'ar'},{id:'ap',name:'AP',detail:'ap'},{id:'sales',name:'Sales'},{id:'exp',name:'Expenses'}];
const line = (account,debit,credit)=>({account,debit,credit});
const entry = (id,date,lines)=>({id,date,lines});
test('ledger diagnostic uses exact cents, cutoff and debit/credit control signs',()=>{
  const state={accounts:accts,entries:[
    entry('a','2026-11-01',[line('ar',100.10,0),line('sales',0,100.10)]),
    entry('b','2026-11-02',[line('exp',30.20,0),line('ap',0,30.20)]),
    entry('c','2026-12-01',[line('bank',100.10,0),line('ar',0,100.10)])
  ]};
  const before=JSON.stringify(state);
  const r=B.closeReview(state,'2026-11-30');
  assert.equal(r.count,2);assert.equal(r.debit,13030);assert.equal(r.credit,13030);
  assert.deepEqual(r.issues,[]);
  assert.deepEqual(r.controlBalances.map(a=>a.cents),[10010,3020]);
  assert.equal(JSON.stringify(state),before);
});
test('offsetting unbalanced journals cannot hide behind a balanced trial balance',()=>{
  const r=B.closeReview({accounts:accts,entries:[
    entry('a','2026-11-01',[line('bank',100,0),line('sales',0,90)]),
    entry('b','2026-11-01',[line('exp',50,0),line('ap',0,60)])
  ]},'2026-11-30');
  assert.equal(r.debit,r.credit);
  assert.equal(r.issues.filter(i=>i.code==='unbalanced-entry').length,2);
});
test('invalid dates, bad amounts, missing accounts, duplicate identities and empty journals are flagged',()=>{
  const r=B.closeReview({accounts:accts,entries:[
    entry('bad','2026-02-30',[]),
    entry('same','2026-11-02',[line('missing',1.234,0),line('sales',0,1)]),
    entry('same','2026-11-02',[])
  ]},'2026-11-30');
  for(const code of ['invalid-date','invalid-amount','missing-account','duplicate-entry-id','too-few-lines'])assert.ok(r.issues.some(i=>i.code===code),code);
  assert.throws(()=>B.closeReview({},'2026-02-30'),/valid closing date/);
});
test('statement coverage and preparation backlog use correct dates and statuses',()=>{
  const r=B.closeReview({accounts:accts,entries:[],recons:[
    {account:'bank',statementDate:'2026-10-31'},{account:'bank',statementDate:'2026-12-31'}
  ],bankTxns:[{status:'new',date:'2026-11-01'},{status:'new',date:'2026-12-01'},{status:'new',date:''},{status:'matched',date:'2026-11-01'}],
    receipts:[{status:'inbox',readStatus:'failed'},{status:'inbox'},{status:'done'}],questions:[{status:'open'},{status:'resolved'}]},'2026-11-30');
  assert.equal(r.recon[0].statementDate,'2026-10-31');assert.equal(r.recon[0].exactDate,false);
  assert.equal(r.pendingBank,1);assert.equal(r.undatedBank,1);assert.equal(r.receiptInbox,2);assert.equal(r.failedReceipts,1);assert.equal(r.openQuestions,1);
});
const header='date,reference,sales,tax,tips,refunds,fees,net\n';
const example='2026-11-15,ABC,100.00,14.98,10,5,3,116.98';
test('settlement normalizes amounts to cents and derives gross-to-net without posting',()=>{
  const [r]=B.settlementRows(header+example);
  assert.equal(r.expected,11698);assert.equal(r.net,11698);assert.equal(r.difference,0);
  assert.equal(B.settlementRows(header+example.replace('116.98','117.00'))[0].difference,2);
});
test('strict settlement import rejects malformed rows, duplicates, unexpected currency and invalid dates',()=>{
  const cases=['2026-02-30,ABC,100,10,0,0,0,110','2026-11-15,ABC,100.001,10,0,0,0,110','2026-11-15,ABC,100,10,0,-1,0,110','2026-11-15,ABC,$100,10,0,0,0,110',example+'\n'+example,'2026-11-15,ABC,100,10'];
  for(const s of cases)assert.throws(()=>B.settlementRows(header+s),s);
  assert.throws(()=>B.settlementRows('arbitrary vendor CSV'),/rows/);
});
test('matching is exact to the cent, within three days and selected bank; excludes discarded lines',()=>{
  const rows=B.settlementRows(header+example);
  const bank=[{id:'hit',account:'bank',date:'2026-11-18',amount:116.98,status:'matched'},{id:'other',account:'different',date:'2026-11-15',amount:116.98},{id:'late',account:'bank',date:'2026-11-19',amount:116.98},{id:'excluded',account:'bank',date:'2026-11-15',amount:116.98,status:'excluded'},{id:'off',account:'bank',date:'2026-11-15',amount:116.99}];
  const [r]=B.settlementMatches(rows,bank,accts[0]);assert.equal(r.status,'candidate');assert.deepEqual(r.matches.map(x=>x.id),['hit']);
  assert.throws(()=>B.settlementMatches(rows,bank,{...accts[0],currency:'USD'}),/CAD/);
});
test('ambiguous candidates and reuse across payouts require manual review',()=>{
  const rows=B.settlementRows(header+example+'\n'+example.replace('ABC','DEF'));
  const bank=[{id:'one',account:'bank',date:'2026-11-15',amount:116.98}];
  assert.deepEqual(B.settlementMatches(rows,bank,accts[0]).map(r=>r.status),['ambiguous','ambiguous']);
  assert.equal(B.settlementMatches(rows.slice(0,1),[...bank,{...bank[0],id:'two'}],accts[0])[0].status,'ambiguous');
  assert.equal(B.settlementMatches(rows,[],accts[0])[0].status,'missing');
  const bad=B.settlementRows(header+example.replace('116.98','117.00'));
  assert.equal(B.settlementMatches(bad,bank,accts[0])[0].status,'variance');
});
test('group metrics exclude locked/billing rows; ratio is weighted by revenue',()=>{
  const r=B.groupMetrics([
    {revenue:10000,costOfSales:2000,operatingExpenses:5000,expenses:7000,netIncome:3000,closed:true},
    {revenue:30000,costOfSales:15000,operatingExpenses:10000,expenses:25000,netIncome:5000,closed:false},
    {locked:true,revenue:999999},{billingRequired:true}
  ]);
  assert.equal(r.revenue,40000);assert.equal(r.grossProfit,23000);assert.equal(r.grossMargin,.575);
  assert.equal(r.available,2);assert.equal(r.total,4);assert.equal(r.closed,1);
  assert.equal(B.groupMetrics([{locked:true}]).grossMargin,null);
});

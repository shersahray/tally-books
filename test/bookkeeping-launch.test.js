'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const B=require('../public/bookkeeping-intelligence');
const AUTO=require('../src/server/automation');
const {createApp}=require('../src/server/app');
const entry=(date,amt)=>({type:'journal',date,lines:[{account:'a1000',debit:amt,credit:0},{account:'a3000',debit:0,credit:amt}]});
test('trial balance nets posted account balances, excludes future entries and flags duplicate accounts',()=>{
  const s={accounts:[{id:'a1000',detail:'bank'},{id:'a3000'},{id:'a3000'}],entries:[
    {id:'j1',...entry('2026-01-01',100.01)},
    {id:'j2',date:'2026-01-02',lines:[{account:'a1000',credit:20,debit:0},{account:'a3000',credit:0,debit:20}]},
    {id:'future',...entry('2026-02-01',200)}]};
  const r=B.closeReview(s,'2026-01-31');
  assert.equal(r.count,2);assert.equal(r.debit,12001);assert.equal(r.credit,12001);
  assert.deepEqual(r.trialBalance.map(x=>[x.id,x.debit,x.credit]),[['a1000',8001,0],['a3000',0,8001]]);
  assert.ok(r.issues.some(i=>i.code==='duplicate-or-missing-account-id'));
});
test('large ledger refuses unsafe aggregate instead of rounding',()=>{
  const s={accounts:[{id:'a1000'},{id:'a3000'}],entries:Array.from({length:100},(_,i)=>({id:String(i),...entry('2026-01-01',999999999999.99)}))};
  assert.throws(()=>B.closeReview(s,'2026-01-31'),/safe cent precision/);
});
test('automation triage is stable, read-only, and never interprets preview as approval',()=>{
  const rows=[{id:'c',status:'pending',preview:[{}],date:'2026-01-02'},{id:'b',status:'pending',stale:true},{id:'d',status:'approved'},
    {id:'a',status:'pending',problem:'missing account'},{id:'e',status:'pending',preview:[],date:'2026-01-01'}];
  const before=JSON.stringify(rows),r=AUTO.triage(rows);
  assert.deepEqual(r.counts,{blocked:2,stale:1,reviewable:1,decided:1});
  assert.deepEqual(r.items.map(x=>x.id),['a','e','b','c','d']);
  assert.equal(JSON.stringify(rows),before);
});
test('settlement control totals do not conceal offsetting variances; candidates never imply posting',()=>{
  const rows=B.settlementRows('date,reference,sales,tax,tips,refunds,fees,net\n2026-01-01,A,100,10,5,3,2,111\n2026-01-02,B,100,10,5,3,2,109\n2026-01-03,C,100,10,5,3,2,110');
  const s={companyId:'x',rev:3,bankTxns:[{id:'b',account:'a',status:'new',date:'2026-01-03',amount:110}]};
  const before=JSON.stringify(s),r=B.settlementReport(s,rows,{id:'a',detail:'bank'});
  assert.equal(r.totals.difference,0);assert.equal(r.absoluteVariance,200);
  assert.equal(r.totals.sales,30000);assert.equal(r.totals.tips,1500);assert.equal(r.totals.refunds,900);
  assert.deepEqual(r.counts,{candidate:1,variance:2,ambiguous:0,missing:0});
  assert.equal(r.status,'preview-only');assert.equal(JSON.stringify(s),before);
});
test('40 locations group report retains exact totals and excludes blocked locations',()=>{
  const rows=Array.from({length:40},()=>({revenue:10000000,costOfSales:3500000,operatingExpenses:4000000,expenses:7500000,netIncome:2500000,closed:true}));
  rows[39].locked=true;
  const m=B.groupMetrics(rows);
  assert.equal(m.available,39);assert.equal(m.total,40);assert.equal(m.netIncome,97500000);assert.equal(m.grossMargin,.65);
});
test('onboarding review never approves go-live even with clean ledger and excludes personal records',()=>{
  const s={companyId:'c',rev:5,company:{name:'Test'},accounts:[{id:'a1000',detail:'bank'},{id:'a3000'}],
    entries:[{id:'j1',...entry('2026-01-01',100)}],employees:[{sin:'PRIVATE'}],bankTxns:[{date:'2026-01-02',status:'new'}]};
  const r=B.onboardingReview(s,'2026-01-31');
  assert.equal(r.status,'not-approved-for-go-live');assert.ok(r.checks.some(c=>c.status==='review'));assert.ok(r.manualChecks.length>=6);
  assert.ok(!JSON.stringify(r).includes('PRIVATE'));
});
test('isolated company restore round-trip; rejects unsupported, duplicate and invalid backups atomically; client denied',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sumlora-recovery-'));
  const server=createApp({dataDir:dir,autoBackup:false,autoFeeds:false,autoWorkflows:false,autoAutomation:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port;
  let owner;
  const req=async(method,url,body,cookie=owner)=>{
    const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json',...(cookie?{cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:r.status,json:await r.json(),cookie:(r.headers.get('set-cookie')||'').split(';')[0]};
  };
  const make=async name=>(await req('POST','/api/companies',{name,province:'QC'})).json.company.id;
  const c=(id,route)=>'/api/c/'+id+route;
  try {
    owner=(await req('POST','/api/auth/setup',{name:'Owner',username:'owner@example.com',password:'correct horse battery staple',firmName:'Restore firm'},null)).cookie;
    const source=await make('Original'),target=await make('Isolated');
    assert.equal((await req('PUT',c(source,'/records/entries/j1'),entry('2026-01-01',123.45))).status,200);
    const b=(await req('GET',c(source,'/backup'))).json;
    assert.equal(b.version,1);
    assert.equal((await req('POST',c(target,'/restore'),b)).status,200);
    const state=async id=>(await req('GET',c(id,'/state'))).json;
    const initial=await state(target);
    assert.deepEqual(B.closeReview(initial,'2026-01-31').trialBalance,B.closeReview(await state(source),'2026-01-31').trialBalance);
    assert.deepEqual(initial.entries.map(x=>x.lines),b.entries.map(x=>x.lines));
    for(const bad of [{...b,version:999},{...b,accounts:[] ,entries:[...b.entries,...b.entries]},{...b,entries:[{id:'broken',...entry('2026-01-01',1),lines:[{account:'nonexistent',debit:1,credit:0}]}]}]){
      const r=await req('POST',c(target,'/restore'),bad);assert.equal(r.status,400,JSON.stringify(r.json));
      assert.deepEqual((await state(target)).entries,initial.entries);
    }
    const user=await req('POST','/api/users',{name:'Client',username:'client@example.com',role:'client',companies:[source],invite:true});
    const client=(await req('POST','/api/auth/link/accept',{token:user.json.user.link,password:'purple walrus harbour lantern'},null)).cookie;
    assert.equal((await req('POST',c(source,'/restore'),b,client)).status,403);
    assert.equal((await req('GET',c(target,'/state'),undefined,client)).status,403);
    assert.ok(fs.readdirSync(path.join(dir,'before-restore')).length>=1);
  } finally {await server.shutdown();fs.rmSync(dir,{recursive:true,force:true});}
});

'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const B=require('../public/bookkeeping-intelligence');
const sample=()=>({
  company:{name:'Example Books'},companyId:'c1',rev:42,
  accounts:[{id:'b',name:'Bank',detail:'bank'},{id:'i',name:'Income'}],
  entries:[{id:'j1',date:'2026-11-30',lines:[{account:'b',debit:123.45,credit:0},{account:'i',debit:0,credit:123.45}]}],
  employees:[{id:'e1',sin:'private',bank:{account:'private'}}],receipts:[{id:'r1'}],attachments:[{id:'a1'}]
});
test('closing working paper is versioned, tied to company/revision and explicitly preliminary',()=>{
  const s=sample(), before=JSON.stringify(s), p=B.workingPaper(s,'2026-11-30');
  assert.equal(p.format,'sumlora-closing-diagnostics');assert.equal(p.version,1);
  assert.equal(p.companyId,'c1');assert.equal(p.revision,42);
  assert.equal(p.status,'preliminary-not-signed-off');assert.equal(p.review.debit,12345);
  assert.equal(p.review.credit,12345);assert.equal(p.manualChecks.length,6);
  assert.ok(!JSON.stringify(p).includes('private'));assert.equal(JSON.stringify(s),before);
});
test('backup preflight accepts portable legacy format, flags external evidence and exposes no private records',()=>{
  const b={...sample(),format:'tally-books-backup',version:1,exportedAt:'2026-12-01T00:00:00Z'};
  const before=JSON.stringify(b),p=B.backupPreflight(b);
  assert.equal(p.status,'structure-only-not-restored');assert.equal(p.counts.entries,1);
  assert.equal(p.ledgerIssues,0);assert.equal(p.debit,p.credit);
  assert.ok(p.warnings.some(w=>w.includes('binary files')));
  assert.ok(!JSON.stringify(p).includes('private'));assert.equal(JSON.stringify(b),before);
});
test('backup checks identify malformed core, unknown version, duplicate records and unbalanced entries',()=>{
  const b={...sample(),format:'tally-books-backup',version:1};
  assert.throws(()=>B.backupPreflight({...b,version:99}),/version 1/);
  assert.throws(()=>B.backupPreflight({...b,entries:{}}),/version 1/);
  assert.throws(()=>B.backupPreflight({...b,accounts:[null]}),/Malformed/);
  b.entries[0].lines[1].credit=120;
  b.contacts=[{id:'dup'},{id:'dup'}];
  const p=B.backupPreflight(b);
  assert.equal(p.ledgerIssues,1);assert.notEqual(p.debit,p.credit);
  assert.ok(p.warnings.some(w=>w.includes('Duplicate IDs')));
});

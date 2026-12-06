'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/payroll-calc');
// Independent expected values: CRA T4127 January 2027, Appendix 1, Scenario 1, Table 1.
test('CRA 2027 published 24-period CPP and CPP2 example',()=>{
  const ytd={pensionable:0,cpp:0,cpp2:0,ei:0};
  for(let i=0;i<24;i++){
    const date=new Date(Date.UTC(2027,Math.floor(i/2),i%2?28:15)).toISOString().slice(0,10);
    const r=P.calc({date,prov:'ON',freq:'semimonthly',gross:4200,ytd});
    assert.equal(r.employee.cpp,i<18?233.11:i===18?13.02:0,'period '+(i+1));
    assert.equal(r.employee.cpp2,({18:124,19:168,20:136})[i]||0,'period '+(i+1));
    for(const k of ['cpp','cpp2','ei'])ytd[k]=P.r2(ytd[k]+r.employee[k]);
    ytd.pensionable+=4200;
  }
  assert.equal(ytd.cpp,4209);assert.equal(ytd.cpp2,428);
});
// CRA T4032QC 2026, worked example above YMPE. Federal tax only, not Quebec income tax.
test('CRA Quebec 2026 published above-YMPE example',()=>{
  const r=P.calc({date:'2026-09-15',prov:'QC',freq:'weekly',gross:1600,ytd:{pensionable:75200,qpp:4479.30,qpp2:24,ei:895.70}});
  for(const [k,v] of Object.entries({qpp:0,qpp2:64,ei:0,qpip:6.88,fedTax:150.19}))assert.equal(r.employee[k],v,k);
  assert.equal(r.annualTaxable,79872);
});
test('CRA 2027 federal and Ontario published bracket constants',()=>{
  const t=P.tableFor('2027-01-01','ON');
  assert.deepEqual(t.fed.A,[0,60044,120088,186157,265203]);
  assert.deepEqual(t.fed.K,[0,3903,10508,16092,26701]);
  assert.deepEqual(t.fed.R,[.14,.205,.26,.29,.33]);
  assert.deepEqual(t.prov.ON.A,[0,55023,110049,150000,220000]);
  assert.deepEqual(t.prov.ON.K,[0,2256,4468,5968,8168]);
  assert.deepEqual(t.prov.ON.V,[.0505,.0915,.1116,.1216,.1316]);
  assert.equal(t.prov.ON.bpa,13261);
  assert.deepEqual(t.prov.ON.surtax,[[5940,.2],[7603,.36]]);
  assert.deepEqual(t.prov.ON.reduction,{base:306,perDependant:566});
});

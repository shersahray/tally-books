'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/payroll-calc');
const X = require('../public/payroll-xml');

const annuals = [0,3500,12000,26000,45000,69000,75000,85000,100000,150000,250000,500000];
const dates = ['2026-07-01','2026-12-31','2027-01-01','2027-12-31'];
const sum = (a, f) => P.r2(a.reduce((n,x)=>n+f(x),0));
for (const date of dates) {
  for (const prov of P.PROVINCES.filter(p=>P.tableFor(date,p))) {
    for (const freq of Object.keys(P.FREQUENCIES)) {
      test(`payroll invariants: ${date} ${prov} ${freq} (24 cases)`,()=>{
        const t=P.tableFor(date,prov);
        for(const annual of annuals) for(const eiExempt of [false,true]){
          const gross=P.r2(annual/P.FREQUENCIES[freq]);
          const a=P.calc({date,prov,freq,gross,eiExempt});
          const label=`${annual}/${eiExempt}`;
          for(const x of [...Object.values(a.employee),...Object.values(a.employer)]) assert.ok(Number.isFinite(x)&&x>=0,label);
          if(eiExempt){assert.equal(a.employee.ei,0,label);assert.equal(a.employer.ei,0,label);}
          for(const k of ['cpp','cpp2','qpp','qpp2']) assert.equal(a.employee[k],a.employer[k],label);
          assert.ok(a.employee.ei <= (prov==='QC'?t.ei.qcMax:t.ei.max),label);
          assert.ok(a.employee.cpp<=t.cpp.max && a.employee.qpp<=t.qpp.max,label);
          assert.ok(a.employee.cpp2<=t.cpp2.max && a.employee.qpp2<=t.cpp2.max,label);
          if(prov==='QC') assert.ok(a.employee.qpip<=t.qpip.max && a.employer.qpip<=t.qpip.erMax,label);
        }
      });
    }
  }
}
test('2027 Ontario full-year ten-person payroll, T4 and XML reconciliation',()=>{
  const salaries=[26000,32500,39000,45500,52000,65000,78000,91000,104000,130000];
  const employees=salaries.map((rate,i)=>({id:'e'+i,name:'Employee '+i+' Demo',prov:'ON',sin:'000000000',dental:1,rate,eiExempt:i===9}));
  const ytd=employees.map(()=>({pensionable:0,cpp:0,cpp2:0,ei:0}));
  const payruns=[];
  for(let j=0;j<26;j++){
    const date=new Date(Date.UTC(2027,0,8+14*j)).toISOString().slice(0,10);
    const lines=employees.map((e,i)=>{
      const gross=e.rate/26, y=ytd[i], a=P.calc({date,prov:'ON',freq:'biweekly',gross,eiExempt:e.eiExempt,ytd:y});
      for(const k of ['cpp','cpp2','ei']) y[k]=P.r2(y[k]+a.employee[k]);
      y.pensionable+=gross;
      const net=P.r2(gross-sum(Object.values(a.employee),x=>x));
      assert.equal(P.r2(net+sum(Object.values(a.employee),x=>x)),gross);
      return {employeeId:e.id,prov:'ON',gross,pensionable:gross,insurable:gross,eiExempt:e.eiExempt,cppExempt:false,ded:a.employee,er:a.employer,net};
    });
    payruns.push({payDate:date,lines});
  }
  const t=P.tableFor('2027-12-24','ON');
  for(const y of ytd){assert.ok(y.cpp<=t.cpp.max);assert.ok(y.cpp2<=t.cpp2.max);assert.ok(y.ei<=t.ei.max);}
  assert.equal(ytd[9].ei,0);
  const ye=P.yearEnd({year:2027,employees,payruns});
  assert.equal(ye.slips.length,10);
  assert.equal(ye.t4sum[14],663000);
  assert.equal(ye.slips.find(s=>s.employeeId==='e9').t4[28].ei,true);
  const all=payruns.flatMap(r=>r.lines);
  for(const [box,key] of [[16,'cpp'],['16A','cpp2'],[18,'ei']])assert.equal(ye.t4sum[box],sum(all,l=>l.ded[key]));
  assert.equal(ye.t4sum[22],sum(all,l=>l.ded.fedTax+l.ded.provTax));
  const employer={name:'Demo Payroll Test Inc.',bn:'123456789RP0001',addr:{line1:'1 Test Street',city:'Ottawa',prov:'ON',postal:'K1A0B1',country:'CAN'}};
  const transmitter={contact:'Test Contact',phone:'613-555-0100',email:'payroll@example.com'};
  const out=X.t4Xml({ye,employees,employer,transmitter,ref:'DEMO2027'});
  assert.equal(out.slips,10);
  assert.equal(X.parseXml(out.xml).name,'Submission');
  assert.equal(out.totals.tot_empt_incamt,ye.t4sum[14]);
  assert.equal(out.totals.tot_itx_ddct_amt,ye.t4sum[22]);
});

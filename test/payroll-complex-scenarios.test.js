'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../public/payroll-calc');
test('BC complete week: daily and weekly overtime, no overlap, double time',()=>{
  assert.deepEqual(P.dailyOvertime({days:[13,8,8,8,8,8,0],rate:20,doubleAfter:12}),{hours:53,regularHours:40,overtimeHours:12,doubleHours:1,regularPay:800,overtimePay:400});
});
test('daily overtime rejects incomplete weeks and impossible hours',()=>{
  assert.throws(()=>P.dailyOvertime({days:[8,8],rate:20}));
  assert.throws(()=>P.dailyOvertime({days:[25,0,0,0,0,0,0],rate:20}));
});
test('Quebec declared and allocated tips: distinct deduction bases and no duplicate cash payout',()=>{
  assert.deepEqual(P.tipBases({prov:'QC',controlled:100,declared:200,allocated:50}),{cashToPay:100,alreadyReceivedOrDeemed:250,taxable:350,pensionable:350,insurable:300,qpipInsurable:300,rl1S:300,rl1T:50,employeeReportedDirect:0});
});
test('Ontario direct tips not included in employer withholding bases',()=>{
  assert.deepEqual(P.tipBases({prov:'ON',controlled:100,direct:200}),{cashToPay:100,alreadyReceivedOrDeemed:0,taxable:100,pensionable:100,insurable:100,qpipInsurable:0,rl1S:0,rl1T:0,employeeReportedDirect:200});
  assert.throws(()=>P.tipBases({prov:'ON',allocated:100}));
  assert.throws(()=>P.tipBases({prov:'QC',direct:100}));
});

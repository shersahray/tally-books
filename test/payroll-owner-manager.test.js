'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/payroll-calc');
const { validateRecord } = require('../src/server/validate');
const employee = (votingControl, prov = 'QC') => validateRecord('employees', 'owner', { name:'Owner', prov, freq:'monthly', payType:'salary', rate:60000, votingControl }, {});
test('voting control strictly above 40 percent automatically exempts EI', () => {
  assert.equal(employee(40).eiExempt, false);
  assert.equal(employee(40.01).eiExempt, true);
  assert.equal(employee(100).eiExempt, true);
  assert.throws(() => employee(101), /between 0 and 100/);
});
for (const prov of ['QC','ON']) test(prov + ' owner salary retains pension and applicable parental insurance', () => {
  const e = employee(100, prov);
  const r = P.calc({ ...e, date:'2026-10-15', gross:5000 });
  assert.equal(r.employee.ei, 0);
  assert.equal(r.employer.ei, 0);
  assert.ok(r.employee.fedTax > 0);
  assert.ok(r.employee[prov === 'QC' ? 'qpp' : 'cpp'] > 0);
  if (prov === 'QC') { assert.ok(r.employee.qpip > 0); assert.ok(r.employer.qpip > 0); }
  const ye = P.yearEnd({ year:2026, employees:[{...e,id:'owner'}], payruns:[{payDate:'2026-10-15',lines:[{employeeId:'owner',prov,gross:5000,eiExempt:true,ded:r.employee,er:r.employer}]}] });
  assert.equal(ye.slips[0].t4[28].ei,true);
  assert.equal(ye.slips[0].t4[24],0);
  assert.equal(ye.slips[0].t4[14],5000);
  if (prov === 'QC') assert.ok(ye.slips[0].t4[56] > 0);
});

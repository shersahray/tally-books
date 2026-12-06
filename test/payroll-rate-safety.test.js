'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateRecord } = require('../src/server/validate');
const P = require('../public/payroll-calc');
test('new payroll cannot be posted without loaded rates', () => {
  const date = '2099-01-01';
  assert.equal(P.tableFor(date), null);
  const store = { get: () => null };
  assert.throws(() => validateRecord('payruns', 'newrun', { payDate: date }, store), /Payroll deduction rates are not loaded/);
});
test('existing payroll cannot be moved to a date without loaded rates', () => {
  const store = { get: (collection) => collection === 'payruns' ? { payDate: '2026-09-15' } : null };
  assert.throws(() => validateRecord('payruns', 'oldrun', { payDate: '2099-01-01' }, store), /Payroll deduction rates are not loaded/);
});

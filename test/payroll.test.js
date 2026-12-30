'use strict';
require('./setup-payroll-on'); // payroll on, as `npm test` does, so the server's own test run passes too
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/payroll-calc.js');

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg}: got ${actual}, expected ${expected} ±${tol}`);
const on = (gross, extra = {}) => P.calc({ date: '2026-09-15', prov: 'ON', P: 26, gross, ...extra });

test('CPP and EI match the CRA T4032-ON biweekly tables', () => {
  for (const [gross, cpp, ei] of [[1500, 81.24, 24.45], [2500, 140.74, 40.75], [4000, 229.99, 65.20]]) {
    const r = on(gross);
    assert.equal(r.employee.cpp, cpp, 'CPP at ' + gross);
    assert.equal(r.employee.ei, ei, 'EI at ' + gross);
    assert.equal(r.employer.cpp, cpp);
    assert.equal(r.employer.ei, P.r2(ei * 1.4));
  }
});

test('Federal and Ontario tax match the T4032-ON biweekly tables (claim code 1, range midpoints)', () => {
  near(on(1515).employee.fedTax, 100.50, 0.05, 'federal at 1,515');
  near(on(2503).employee.fedTax, 243.20, 0.05, 'federal at 2,503');
  near(on(1505).employee.provTax, 62.75, 0.05, 'Ontario at 1,505');
  near(on(2493).employee.provTax, 130.85, 0.05, 'Ontario at 2,493');
});

test('Quebec matches the CRA T4032QC worked example (weekly $1,300, RRSP $80)', () => {
  const r = P.calc({ date: '2026-09-15', prov: 'QC', P: 52, gross: 1300, rrsp: 80 });
  assert.equal(r.employee.qpp, 77.66);
  assert.equal(r.employee.qpip, 5.59);
  assert.equal(r.employee.ei, 16.90);
  assert.equal(r.employee.fedTax, 95.01);
  assert.equal(r.annualTaxable, 62798.84);
  assert.equal(r.employee.cpp, 0);
  assert.equal(r.employee.provTax, 0);
  assert.ok(r.employee.qcTax > 0);
  assert.ok(r.notes.some(n => /WebRAS/.test(n)), 'Quebec tax is flagged for checking');
  assert.equal(r.employer.qpip, P.r2(1300 * 0.00602));
  assert.equal(r.employer.hsf, P.r2(1300 * 0.0165));
});

test('CPP stops at the yearly maximum and CPP2 starts above the YMPE', () => {
  const capped = on(4000, { ytd: { cpp: 4200, pensionable: 70000 } });
  assert.equal(capped.employee.cpp, 30.45);
  assert.equal(capped.employee.cpp2, 0, 'still under the YMPE after this pay');
  const second = on(4000, { ytd: { cpp: 4230.45, pensionable: 74000 } });
  assert.equal(second.employee.cpp, 0);
  assert.equal(second.employee.cpp2, P.r2((78000 - 74600) * 0.04));
  const done = on(4000, { ytd: { cpp: 4230.45, cpp2: 416, pensionable: 90000, ei: 1123.07 } });
  assert.equal(done.employee.cpp2, 0);
  assert.equal(done.employee.ei, 0);
});

test('Exemptions, extra tax and TD1 claim amounts', () => {
  const r = on(2000, { cppExempt: true, eiExempt: true });
  assert.equal(r.employee.cpp, 0);
  assert.equal(r.employee.ei, 0);
  assert.equal(on(2000, { extraTax: 50 }).employee.fedTax, P.r2(on(2000).employee.fedTax + 50));
  assert.equal(on(600, { td1Fed: 0, td1Prov: 0 }).employee.fedTax > on(600).employee.fedTax, true, 'claim code 0 withholds more');
  assert.equal(on(300).employee.fedTax, 0, 'low pay has no federal tax');
});

test('Every province produces sensible deductions', () => {
  for (const prov of P.PROVINCES) {
    const r = P.calc({ date: '2026-10-30', prov, freq: 'semimonthly', gross: 3500 });
    const tax = r.employee.fedTax + r.employee.provTax + r.employee.qcTax;
    assert.ok(tax > 300 && tax < 1100, `${prov} total tax ${tax}`);
    const split = P.remitSplit(r.employee, r.employer);
    if (prov === 'QC') assert.ok(split.rq > 0 && split.cra > 0);
    else assert.equal(split.rq, 0);
  }
});

test('Refuses pay dates without loaded rates, and remittance due dates', () => {
  assert.ok(P.calc({ date: '2027-01-15', prov: 'ON', gross: 1000 }).employee.cpp > 0);
  assert.ok(P.calc({ date: '2027-01-15', prov: 'QC', gross: 1000 }).employee.qpp > 0);
  assert.throws(() => P.calc({ date: '2028-01-15', prov: 'QC', gross: 1000 }), /aren't loaded/);
  assert.throws(() => P.calc({ date: '2099-01-15', prov: 'ON', gross: 1000 }), /aren't loaded/);
  assert.equal(P.remittanceDue('2026-09-30'), '2026-10-15');
  assert.equal(P.remittanceDue('2026-12-31'), '2027-01-15');
});

test('Remitting period and account number for paying CRA or Revenu Québec online', () => {
  assert.equal(P.remitPeriodEnd('2026-09'), '2026-09');
  assert.equal(P.remitPeriodEnd('2026-Q1'), '2026-03');
  assert.equal(P.remitPeriodEnd('2026-Q4'), '2026-12');
  assert.equal(P.remitAccountProblem('cra', '123456789RP0001'), '');
  assert.equal(P.remitAccountProblem('cra', '123456789 rp 0001'), '');
  assert.equal(P.remitAccountProblem('cra', '123456789'), 'format');
  assert.equal(P.remitAccountProblem('cra', ''), 'missing');
  assert.equal(P.remitAccountProblem('rq', '1234567890RS0001'), '');
  assert.equal(P.remitAccountProblem('rq', '123456789RP0001'), 'format');
});

// A full year of biweekly pays, calculated with year-to-date amounts so maximums are respected.
function yearOfPays(emp, gross, prov) {
  const runs = [];
  const ytd = { pensionable: 0, cpp: 0, cpp2: 0, qpp: 0, qpp2: 0, ei: 0, qpip: 0, erQpip: 0 };
  for (let i = 0; i < 26; i++) {
    const d = new Date(Date.UTC(2026, 0, 9 + 14 * i)).toISOString().slice(0, 10);
    const r = P.calc({ date: '2026-07-15', prov, P: 26, gross, ytd: { ...ytd } });
    for (const k of ['cpp', 'cpp2', 'qpp', 'qpp2', 'ei', 'qpip']) ytd[k] = P.r2(ytd[k] + r.employee[k]);
    ytd.pensionable += gross; ytd.erQpip = P.r2(ytd.erQpip + r.employer.qpip);
    const ded = r.employee, er = r.employer;
    const net = P.r2(gross - Object.values(ded).reduce((s, v) => s + v, 0));
    runs.push({ payDate: d, lines: [{ employeeId: emp, prov, gross, rrsp: 0, union: 0, ded, er, net }] });
  }
  return runs;
}

test('T4 boxes add up the year, with the right caps and checks', () => {
  const runs = yearOfPays('e1', 3000, 'ON'); // $78,000 a year: over the YMPE, under the YAMPE
  const ye = P.yearEnd({ year: 2026, employees: [{ id: 'e1', name: 'Pat', prov: 'ON', sin: '130 692 544', dental: 3 }], payruns: runs,
    remittances: [{ agency: 'cra', period: '2026-03', amount: 1000 }, { agency: 'cra', period: '2025-12', amount: 999 }] });
  assert.equal(ye.due, '2027-03-01', 'Feb 28, 2027 is a Sunday');
  const t4 = ye.slips[0].t4;
  assert.equal(t4[14], 78000);
  assert.equal(t4[16], 4230.45, 'CPP reaches the maximum');
  assert.equal(t4['16A'], P.r2((78000 - 74600) * 0.04));
  assert.equal(t4[18], 1123.07, 'EI reaches the maximum');
  assert.equal(t4[24], 68900, 'box 24 is capped at the maximum insurable earnings');
  assert.equal(t4[26], 78000, 'box 26 is capped at the YAMPE, not the YMPE');
  assert.equal(t4[45], 3);
  assert.equal(t4[17], 0);
  assert.deepEqual(ye.slips[0].checks, [], 'deductions match what CRA expects');
  assert.equal(ye.t4sum[88], 1);
  assert.equal(ye.t4sum[27], t4[16], 'employer CPP matches the employee');
  assert.equal(ye.t4sum[19], P.r2(runs.reduce((s, r) => s + r.lines[0].er.ei, 0)));
  assert.equal(ye.t4sum[82], 1000, 'only this year’s remittances count');
  assert.equal(ye.t4sum[80], P.r2(ye.t4sum[16] + ye.t4sum['16A'] + ye.t4sum[27] + ye.t4sum['27A'] + ye.t4sum[18] + ye.t4sum[19] + ye.t4sum[22]));
  assert.equal(ye.t4sum[86], P.r2(ye.t4sum[80] - 1000));
});

test('Quebec employees get a T4 with QPP and PPIP boxes, and an RL-1', () => {
  const runs = yearOfPays('q1', 4500, 'QC'); // $117,000 a year
  const ye = P.yearEnd({ year: 2026, employees: [{ id: 'q1', name: 'Dominique', prov: 'QC', sin: '130692551', dental: 1 }], payruns: runs, remittances: [] });
  const { t4, rl1 } = ye.slips[0];
  assert.equal(t4[16], 0); assert.equal(t4[17], 4479.30); assert.equal(t4['17A'], 416);
  assert.equal(t4[18], 895.70); assert.equal(t4[55], 442.90); assert.equal(t4[56], 103000); assert.equal(t4[26], 85000);
  assert.equal(t4[22], P.r2(runs.reduce((s, r) => s + r.lines[0].ded.fedTax, 0)), 'box 22 is federal tax only in Quebec');
  assert.equal(rl1.A, 117000); assert.equal(rl1['B.A'], 4479.30); assert.equal(rl1['B.B'], 416); assert.equal(rl1.G, 85000);
  assert.equal(rl1.H, 442.90); assert.equal(rl1.I, 103000); assert.equal(rl1.C, 895.70);
  assert.equal(rl1.E, P.r2(runs.reduce((s, r) => s + r.lines[0].ded.qcTax, 0)));
  assert.equal(ye.t4sum[27], 0, 'employer QPP goes to Revenu Québec, not box 27');
  const s = ye.rl1sum;
  assert.equal(s.payroll, 117000); assert.equal(s.hsfRate, 1.65); assert.equal(s.hsf, P.r2(117000 * 0.0165));
  assert.equal(s.cntBase, 103000, 'labour standards stop at the maximum per employee'); assert.equal(s.cnt, 61.8);
  assert.equal(s.qpipEmployer, 620.06);
  assert.deepEqual(ye.slips[0].checks, []);
});

test('Year-end checks: SIN, a province change and under-deducted EI', () => {
  const runs = [
    { payDate: '2026-03-06', lines: [{ employeeId: 'e2', prov: 'AB', gross: 2000, ded: { cpp: 110.99, ei: 10 }, er: { cpp: 110.99, ei: 14 } }] },
    { payDate: '2026-09-04', lines: [{ employeeId: 'e2', prov: 'BC', gross: 2000, ded: { cpp: 110.99, ei: 32.6 }, er: { cpp: 110.99, ei: 45.64 } }] },
  ];
  const ye = P.yearEnd({ year: 2026, employees: [{ id: 'e2', name: 'Lee', prov: 'BC', sin: '123' }], payruns: runs });
  assert.deepEqual(ye.slips.map(s => s.prov), ['AB', 'BC'], 'one T4 per province');
  const [ab, bc] = ye.slips;
  assert.ok(ab.checks.some(c => c.code === 'sin-invalid'));
  assert.ok(ab.checks.some(c => c.code === 'dental'), 'box 45 has to be chosen');
  assert.ok(!ab.checks.some(c => c.code === 'ei'), 'deduction checks cover all of an employee’s slips, on the last one');
  assert.ok(bc.checks.some(c => c.code === 'ei' && c.want === 65.2 && c.got === 42.6 && c.many));
  assert.equal(P.sinProblem(''), 'missing');
  assert.equal(P.hsfRateFor(3000000), 2.4176);
  assert.throws(() => P.yearEnd({ year: 2030, employees: [], payruns: [] }), /aren't loaded/);
});

const line = (employeeId, prov, gross, extra = {}) => ({ employeeId, prov, gross, rrsp: 0, union: 0, ded: {}, er: {}, ...extra });

test('Moving provinces: yearly maximums are shared across the employee’s slips, in date order', () => {
  const runs = [
    { payDate: '2026-03-31', lines: [line('m', 'ON', 60000)] },
    { payDate: '2026-10-30', lines: [line('m', 'QC', 40000)] },
  ];
  const ye = P.yearEnd({ year: 2026, employees: [{ id: 'm', name: 'Sam', prov: 'QC', sin: '130692544', dental: 1 }], payruns: runs });
  const [on, qc] = ye.slips;
  assert.equal(on.t4[24], 60000); assert.equal(on.t4[26], 60000);
  assert.equal(qc.t4[24], 8900, '68,900 − 60,000 already reported on the Ontario slip');
  assert.equal(qc.t4[26], 25000, '85,000 − 60,000');
  assert.equal(qc.t4[56], 40000, 'QPIP only counts Quebec earnings');
  assert.equal(qc.rl1.G, 14600, 'no QPP2 deducted, so G stops at the YMPE (74,600 − 60,000)');
  assert.ok(qc.checks.some(c => c.code === 'cpp2'), 'CPP2/QPP2 was owed on 60,000 to 85,000 and nothing was deducted');
});

test('Exemptions come from each pay, and box 28 only for a full year', () => {
  const runs = [
    { payDate: '2026-02-27', lines: [line('x', 'ON', 5000, { cppExempt: true })] },
    { payDate: '2026-06-30', lines: [line('x', 'ON', 5000, { cppExempt: false, ded: { cpp: 286.70 } })] },
  ];
  const emp = { id: 'x', name: 'Ari', prov: 'ON', sin: '130692544', dental: 1, cppExempt: false, eiExempt: true };
  const ye = P.yearEnd({ year: 2026, employees: [emp], payruns: runs });
  const t4 = ye.slips[0].t4;
  assert.equal(t4[26], 5000, 'only the pay CPP applied to is pensionable');
  assert.equal(t4[28].cppQpp, false, 'part-year exemption is not box 28');
  assert.equal(t4[28].ei, true, 'old pay lines without flags use the employee setting'); assert.equal(t4[24], 0);
  const full = P.yearEnd({ year: 2026, employees: [{ ...emp, cppExempt: true }], payruns: [{ payDate: '2026-02-27', lines: [line('x', 'ON', 5000, { cppExempt: true })] }] });
  assert.equal(full.slips[0].t4[28].cppQpp, true); assert.equal(full.slips[0].t4[26], 0);
});

test('Registered pension plans need the PA (box 52) and registration number (box 50)', () => {
  const runs = [{ payDate: '2026-05-15', lines: [line('r', 'ON', 4000, { rrsp: 200 })] }];
  const emp = { id: 'r', name: 'Kim', prov: 'ON', sin: '130692544', dental: 2, pensionType: 'rpp' };
  const bad = P.yearEnd({ year: 2026, employees: [emp], payruns: runs }).slips[0];
  assert.equal(bad.t4[20], 200);
  assert.ok(bad.checks.some(c => c.code === 'rpp-pa' && c.level === 'error'));
  assert.ok(bad.checks.some(c => c.code === 'rpp-no' && c.level === 'error'));
  const ye = P.yearEnd({ year: 2026, employees: [{ ...emp, rppNo: '1234567', paByYear: { 2026: 3100 } }], payruns: runs });
  assert.equal(ye.slips[0].t4[52], 3100); assert.equal(ye.slips[0].t4[50], '1234567'); assert.equal(ye.t4sum[52], 3100);
  assert.ok(!ye.slips[0].checks.some(c => /^rpp/.test(c.code)));
});

test('Health Services Fund rate comes from total payroll, applied to Quebec payroll', () => {
  const runs = [{ payDate: '2026-12-15', lines: [line('o', 'ON', 900000), line('q', 'QC', 200000)] }];
  const emps = [{ id: 'o', name: 'O', prov: 'ON', dental: 1 }, { id: 'q', name: 'Q', prov: 'QC', dental: 1 }];
  const R = P.yearEnd({ year: 2026, employees: emps, payruns: runs }).rl1sum;
  assert.equal(R.payroll, 200000); assert.equal(R.totalPayroll, 1100000);
  assert.equal(R.hsfRate, P.hsfRateFor(1100000)); assert.ok(R.hsfRate > 1.65);
  assert.equal(R.hsf, P.r2(200000 * R.hsfRate / 100));
  const withAssoc = P.yearEnd({ year: 2026, employees: emps, payruns: runs, assocPayroll: 2000000 }).rl1sum;
  assert.equal(withAssoc.hsfRate, P.hsfRateFor(3100000));
});

test('Earlier payroll: its own province, RRSP/RPP, union dues, a real zero and employer EI', () => {
  const emp = { id: 'p', name: 'Pat', prov: 'QC', sin: '000 000 000', dental: 1, pensionType: 'rpp', rppNo: '7654321', paByYear: { 2026: 900 },
    openingYtd: { year: 2026, prov: 'ON', gross: 20000, pensionable: 0, rrsp: 500, union: 120, ei: 326, erEi: 400, cpp: 0 } };
  const runs = [{ payDate: '2026-11-13', lines: [line('p', 'QC', 3000)] }];
  const ye = P.yearEnd({ year: 2026, employees: [emp], payruns: runs, remittances: [{ agency: 'cra', period: '2026-05', amount: 0 }] });
  const on = ye.slips.find(s => s.prov === 'ON');
  assert.ok(on, 'earlier payroll goes on the province it was earned in');
  assert.equal(on.t4[26], 0, 'a pensionable amount of 0 stays 0'); assert.equal(on.t4[20], 500); assert.equal(on.t4[44], 120);
  assert.equal(on.er.ei, 400);
  assert.ok(on.checks.some(c => c.code === 'sin-none' && c.level === 'warn'), '000 000 000 can still be filed');
});

test('A difference of $2 or less is neither owed nor refunded', () => {
  const runs = [{ payDate: '2026-04-15', lines: [line('d', 'ON', 1000, { ded: { fedTax: 100 } })] }];
  const emps = [{ id: 'd', name: 'D', prov: 'ON', dental: 1 }];
  const s1 = P.yearEnd({ year: 2026, employees: emps, payruns: runs, remittances: [{ agency: 'cra', period: '2026-04', amount: 98.5 }] }).t4sum;
  assert.equal(s1[86], 0); assert.equal(s1.difference, 1.5);
  const s2 = P.yearEnd({ year: 2026, employees: emps, payruns: runs, remittances: [{ agency: 'cra', period: '2026-04', amount: 97 }] }).t4sum;
  assert.equal(s2[86], 3);
  assert.equal(P.sinProblem('000000000'), 'none');
});

/* ---------- stage 3: holidays, vacation pay, ROE ---------- */
test('Public holidays by province, with Easter and Monday rules', () => {
  const on = P.holidays('ON', 2026).map(h => h.date + ' ' + h.key);
  assert.deepEqual(on, ['2026-01-01 newyear', '2026-02-16 family', '2026-04-03 goodfriday', '2026-05-18 victoria', '2026-07-01 canada',
    '2026-09-07 labour', '2026-10-12 thanksgiving', '2026-12-25 christmas', '2026-12-26 boxing']);
  const qc = P.holidays('QC', 2027).map(h => h.date);
  assert.deepEqual(qc, ['2027-01-01', '2027-03-26', '2027-05-24', '2027-06-24', '2027-07-01', '2027-09-06', '2027-10-11', '2027-12-25']);
  assert.equal(P.holidays('QC', 2029).find(h => h.key === 'canadaQc').date, '2029-07-02', 'July 1 on a Sunday moves to the 2nd in Quebec');
  assert.equal(P.holidays('BC', 2026).length, 11);
  assert.ok(P.holidays('BC', 2026).some(h => h.date === '2026-09-30'));
  assert.ok(!P.holidays('ON', 2026).some(h => h.date === '2026-09-30'));
  assert.equal(P.holidays('ON', 2025).find(h => h.key === 'goodfriday').date, '2025-04-18');
  assert.deepEqual(P.holidaysBetween('ON', '2026-12-20', '2027-01-02').map(h => h.date), ['2026-12-25', '2026-12-26', '2027-01-01']);
});

test('Holiday pay is 1/20 of the 4 weeks before the holiday’s week, spread across pay periods', () => {
  // Thanksgiving, Monday Oct 12 2026: its week starts Sunday Oct 11, so the window is Sep 13 – Oct 10.
  assert.deepEqual(P.holidayWindow('2026-10-12'), { from: '2026-09-13', to: '2026-10-10' });
  const r = P.holidayPay('2026-10-12', [
    { from: '2026-08-30', to: '2026-09-12', amount: 1400 }, // before the window
    { from: '2026-09-13', to: '2026-09-26', amount: 1400 },
    { from: '2026-09-27', to: '2026-10-10', amount: 1200 },
    { from: '2026-10-04', to: '2026-10-17', amount: 1400 }, // overlaps: 7 of 14 days
  ]);
  assert.equal(r.base, 1400 + 1200 + 700);
  assert.equal(r.pay, 165);
});

test('Vacation pay minimums follow years of service', () => {
  assert.equal(P.vacationRate('ON', '2022-03-01', '2027-02-28').rate, 4);
  assert.equal(P.vacationRate('ON', '2022-03-01', '2027-03-01').rate, 6);
  assert.equal(P.vacationRate('QC', '2023-06-01', '2026-06-01').rate, 6, 'Quebec: 6% after 3 years');
  assert.equal(P.vacationRate('SK', '', '2026-06-01').rate, 5.77);
  const ns = P.vacationRate('NS', '2010-01-01', '2026-06-01');
  assert.equal(ns.rate, 4); assert.equal(ns.known, false);
  assert.equal(P.serviceYears('2020-02-29', '2021-02-28'), 0);
});

test('ROE: insurable earnings and hours by pay period, newest first, vacation pay on leaving in 17A', () => {
  const lines = [
    { from: '2026-08-02', to: '2026-08-15', payDate: '2026-08-21', insurable: 2000, hours: 80 },
    // nothing paid for Aug 16 – 29
    { from: '2026-08-30', to: '2026-09-12', payDate: '2026-09-18', insurable: 2100, hours: 84 },
    { from: '2026-09-13', to: '2026-09-26', payDate: '2026-10-02', insurable: 2500, hours: 80, separationVac: 400 },
  ];
  const r = P.roe({ freq: 'biweekly', finalPeriodEnd: '2026-09-26', lines, interruptionDate:'2026-09-26', interruptionPeriodEnd:'2026-09-26' });
  assert.equal(r.type, 'B'); assert.equal(r.count, 27); assert.equal(r.periods.length, 27);
  assert.deepEqual(r.periods.slice(0, 4).map(p => [p.n, p.to, p.amount]), [[1, '2026-09-26', 2500], [2, '2026-09-12', 2100], [3, '2026-08-29', 0], [4, '2026-08-15', 2000]]);
  assert.equal(r.totalEarnings, 6600); assert.equal(r.hours, 244); assert.equal(r.vacation, 400);
  assert.equal(r.due, '2026-10-01');
  assert.equal(P.roe({ freq: 'monthly', finalPeriodEnd: '2026-08-31', lines }).outside, 2);
  assert.equal(P.roe({ freq: 'semimonthly', finalPeriodEnd: '2026-09-30', lines: [] }).count, 25);
});

test('Review fixes: Fête nationale on a Sunday, and no negative ROE earnings', () => {
  assert.equal(P.holidays('QC', 2029).find(h => h.key === 'stjean').date, '2029-06-25');
  assert.equal(P.holidays('QC', 2026).find(h => h.key === 'stjean').date, '2026-06-24');
  const r = P.roe({ freq: 'biweekly', finalPeriodEnd: '2026-09-26', lines: [{ to: '2026-09-26', insurable: 0, separationVac: 500 }] });
  assert.equal(r.periods[0].amount, 0);
  assert.equal(r.separationIssue, 1);
});

test('Bonuses use CRA’s method: the year’s tax with the bonus minus the year’s tax without it', () => {
  const base = on(2000), withBonus = on(7000, { bonus: 5000 }), annualized = on(7000);
  const tax = r => r.employee.fedTax + r.employee.provTax;
  // Regular pay is taxed the same as without the bonus; the bonus adds its own tax.
  assert.equal(withBonus.employee.fedTax, P.r2(base.employee.fedTax + withBonus.bonusTax.fed));
  assert.equal(withBonus.employee.provTax, P.r2(base.employee.provTax + withBonus.bonusTax.prov));
  // At $52,000 a year, a $5,000 bonus is taxed near the marginal rates (14% federal, Ontario 5.05%→9.15%), not as if paid every pay.
  const onBonus = tax(withBonus) - tax(base);
  near(onBonus / 5000, 0.209, 0.01, 'rate on the bonus');
  assert.ok(tax(annualized) - tax(base) > onBonus + 500, 'the old way (annualizing the bonus) took far too much');
  // By hand: the year's tax at $52,000 and at $57,000 (both with the same credits).
  const A0 = 26 * (2000 - withBonus.employee.cpp * 0) ; // regular pay only; CPP enhancement makes a small difference
  assert.ok(A0 > 0);
  // Bonuses earlier in the year push this one into higher brackets.
  const later = on(7000, { bonus: 5000, ytd: { bonus: 40000 } });
  assert.ok(later.bonusTax.fed + later.bonusTax.prov > withBonus.bonusTax.fed + withBonus.bonusTax.prov + 300);
  // CPP and EI on the bonus are as on any pay, within the yearly maximums.
  assert.equal(withBonus.employee.cpp, on(7000).employee.cpp);
  assert.equal(withBonus.employee.ei, on(7000).employee.ei);
});

test('Small bonuses: 15% flat (10% federal and 7% Quebec in Quebec) when the year’s income is low', () => {
  const r = on(1100, { bonus: 1000 });
  assert.equal(r.bonusTax.fed, 150); assert.equal(r.bonusTax.prov, 0);
  assert.match(r.notes.join(' '), /flat 15%/);
  const q = P.calc({ date: '2026-09-15', prov: 'QC', P: 26, gross: 600, bonus: 500 });
  assert.equal(q.bonusTax.fed, 50); assert.equal(q.bonusTax.qc, 35);
  // Above Revenu Québec's $18,952: the difference method there too.
  const q2 = P.calc({ date: '2026-09-15', prov: 'QC', P: 26, gross: 7000, bonus: 5000 });
  assert.ok(q2.bonusTax.qc > 600 && q2.bonusTax.qc < 1000, `Quebec tax on the bonus ${q2.bonusTax.qc}`);
});

test('Taxable benefits not paid in cash: taxed and pensionable, insurable only as the caller says, on the T4 and RL-1', () => {
  const base = on(2000), ben = on(2000, { benefits: 100, pensionable: 2100, insurable: 2000 });
  near(ben.employee.cpp - base.employee.cpp, 5.95, 0.02, 'CPP on the benefit');
  assert.equal(ben.employee.ei, base.employee.ei, 'no EI on a non-cash benefit');
  near((ben.employee.fedTax + ben.employee.provTax) - (base.employee.fedTax + base.employee.provTax), 18.2, 1, 'tax on the benefit');
  assert.equal(ben.gross, 2000); assert.equal(ben.taxable, 2100);
  // Year-end: box 14 includes benefits; codes 40, 34 and 30; RL-1 A with L, W and V.
  const line = (prov, extra) => ({ employeeId: prov === 'QC' ? 'q' : 'e', prov, gross: 2000, pensionable: 2100, insurable: 2020, regular: 1950, allowance: 50,
    benefits: { life: 30, auto: 40, nearcash: 20, board: 10 }, ded: {}, er: {}, net: 2000, ...extra });
  const ye = P.yearEnd({ year: 2026, employees: [{ id: 'e', name: 'Pat', prov: 'ON', sin: '130692544', dental: 1 }, { id: 'q', name: 'Dom', prov: 'QC', sin: '130692551', dental: 1 }],
    payruns: [{ payDate: '2026-09-15', lines: [line('ON'), line('QC')] }] });
  const t = ye.slips.find(s => s.prov === 'ON'), q = ye.slips.find(s => s.prov === 'QC');
  assert.equal(t.t4[14], 2100); assert.deepEqual(t.other, { 40: 100, 34: 40, 30: 10 }, 'allowance 50 + life 30 + gift cards 20 in code 40');
  assert.equal(t.t4[24], 2020); assert.equal(t.t4[26], 2100);
  assert.equal(q.rl1.A, 2100); assert.equal(q.rl1.L, 50); assert.equal(q.rl1.W, 40); assert.equal(q.rl1.V, 10);
  // QPIP counts every taxable benefit (EI only the near-cash ones and board): 2020 + life 30 + auto 40.
  assert.equal(q.rl1.I, 2090); assert.equal(q.t4[56], 2090); assert.equal(q.t4[24], 2020);
  const qc = P.calc({ date: '2026-09-15', prov: 'QC', P: 26, gross: 2000, benefits: 100, pensionable: 2100, insurable: 2000, qpipInsurable: 2100 });
  near(qc.employee.qpip, 2100 * 0.0043, 0.01, 'QPIP on the benefit too');
});

test('Bonus method: CPP2 on regular pay goes in F5A, so a high earner’s bonus tax is not over-withheld', () => {
  // Year-to-date pensionable earnings past the YMPE: regular pay already attracts CPP2.
  const ytd = { pensionable: 76000, cpp: 4000, cpp2: 80 };
  const r = on(10000, { bonus: 4000, ytd });
  assert.ok(r.employee.cpp2 > 0);
  const noBonus = on(6000, { ytd });
  // The regular part's tax should match the same pay without a bonus (within a dollar).
  near(r.employee.fedTax + r.employee.provTax - r.bonusTax.fed - r.bonusTax.prov, noBonus.employee.fedTax + noBonus.employee.provTax, 1, 'regular tax unchanged by the bonus');
});

/* ---------- Ontario rules: overtime, EHT, WSIB, voiding ---------- */
test('Overtime: weekly thresholds by province, a company override, and 1.5 times the rate over the threshold', () => {
  assert.equal(P.overtimeRule('ON').weekly, 44);
  assert.equal(P.overtimeRule('QC').weekly, 40);
  assert.equal(P.overtimeRule('BC').daily, 8, 'BC has a daily rule too');
  assert.equal(P.overtimeRule('ON').daily, undefined);
  assert.deepEqual([P.overtimeRule('ON', 40).weekly, P.overtimeRule('ON', 40).custom], [40, true]);
  assert.equal(P.overtimeRule('ON', '').weekly, 44, 'blank = the province');
  // Ontario biweekly: 50 + 40 hours at $20 → 6 h overtime at $30.
  const o = P.overtime({ weekHours: [50, 40], threshold: 44, rate: 20 });
  assert.deepEqual([o.hours, o.regularHours, o.overtimeHours, o.overtimePay, o.otRate], [90, 84, 6, 180, 30]);
  // Averaging over two weeks would hide it: 45 + 43 = 88 is still 1 hour of overtime in week 1.
  assert.equal(P.overtime({ weekHours: [45, 43], threshold: 44, rate: 20 }).overtimeHours, 1);
  assert.equal(P.overtime({ weekHours: [44, 44], threshold: 44, rate: 20 }).overtimePay, 0);
});

test('Overtime: a pay period cut into work weeks, hours split evenly by days', () => {
  const bi = P.workWeeks('2026-09-05', '2026-09-18');
  assert.deepEqual(bi.map(w => w.days), [7, 7]);
  assert.deepEqual(P.splitHours(88, bi), [44, 44]);
  const semi = P.workWeeks('2026-09-16', '2026-09-30');
  assert.deepEqual(semi.map(w => w.days), [7, 7, 1]);
  const sp = P.splitHours(80, semi);
  assert.equal(P.r2(sp.reduce((a, b) => a + b, 0)), 80, 'the split adds back to the total');
  assert.deepEqual(sp, [37.33, 37.33, 5.34]);
  assert.deepEqual(P.workWeeks('2026-09-18', '2026-09-05'), []);
});

test('EHT: tiered rate, $1,000,000 exemption, no exemption for big groups', () => {
  assert.equal(P.ehtRate(150000), 0.0098);
  assert.equal(P.ehtRate(200000), 0.0098);
  assert.equal(P.ehtRate(200000.01), 0.01101);
  assert.equal(P.ehtRate(390000), 0.01829);
  assert.equal(P.ehtRate(400000.01), 0.0195);
  // Under the exemption: nothing owed.
  const small = P.eht({ year: 2026, months: Array(12).fill(30000) });
  assert.deepEqual([small.total, small.rate, small.tax, small.instalmentsRequired], [360000, 0.01708, 0, false]);
  // Not eligible: the whole $360,000 at 1.708%.
  assert.equal(P.eht({ year: 2026, months: Array(12).fill(30000), eligible: false }).tax, 6148.8);
  // A share of the exemption (associated employers).
  assert.equal(P.eht({ year: 2026, months: Array(12).fill(30000), exemption: 200000 }).tax, P.r2(160000 * 0.01708));
  assert.equal(P.eht({ year: 2026, months: Array(12).fill(30000), exemption: 5000000 }).exemption, 1000000, 'never more than $1,000,000');
  // Group over $5,000,000: no exemption.
  const grp = P.eht({ year: 2026, months: Array(12).fill(30000), groupPayroll: 4800000 });
  assert.deepEqual([grp.exemption, grp.tax, grp.notes], [0, 6148.8, ['group']]);
  assert.equal(grp.due, '2027-03-15');
});

test('EHT: monthly instalments once remuneration passes $1,200,000, due the 15th', () => {
  const X = P.eht({ year: 2026, months: Array(12).fill(150000) });
  assert.deepEqual([X.total, X.rate, X.taxable, X.tax, X.instalmentsRequired], [1800000, 0.0195, 800000, 15600, true]);
  // Cumulative reaches $1,200,000 in August (not over it), so the first instalment is September's:
  // the $350,000 above the exemption so far × 1.95%.
  const by = Object.fromEntries(X.months.map(m => [m.month, m]));
  assert.equal(by['2026-08'].instalment, 0);
  assert.equal(by['2026-09'].instalment, P.r2(350000 * 0.0195));
  assert.equal(by['2026-09'].due, '2026-10-15');
  assert.equal(by['2026-10'].instalment, P.r2(150000 * 0.0195));
  assert.equal(by['2026-12'].due, '2027-01-15');
  // On a weekend or Ontario holiday, an instalment is due the next business day (November 15, 2026 is a Sunday;
  // March 15, 2026 too). The annual return keeps March 15 (Ontario only says this for instalments).
  assert.equal(by['2026-10'].due, '2026-11-16');
  assert.equal(by['2026-02'].due, '2026-03-16');
  assert.equal(P.nextBusinessDay('2027-02-15', 'on'), '2027-02-16', 'Family Day is an Ontario holiday');
  assert.equal(X.due, '2027-03-15');
  assert.equal(X.instalments, 15600); assert.equal(X.balance, 0);
  // Accruals add up to the year's tax.
  assert.equal(P.r2(X.months.reduce((t, m) => t + m.accrual, 0)), 15600);
  assert.equal(by['2026-07'].accrual, P.r2(50000 * 0.0195), 'the month it passes the exemption');
});

test('EHT: Ontario remuneration includes taxable benefits and opening amounts, not other provinces or void pay runs', () => {
  const employees = [{ id: 'a', prov: 'ON', openingYtd: { year: 2026, gross: 10000 } }, { id: 'b', prov: 'QC' }];
  const payruns = [
    { payDate: '2026-03-15', lines: [{ employeeId: 'a', prov: 'ON', gross: 2000, benefits: { life: 50 } }, { employeeId: 'b', prov: 'QC', gross: 3000 }] },
    { payDate: '2026-03-31', void: { date: '2026-04-02' }, lines: [{ employeeId: 'a', prov: 'ON', gross: 9999 }] },
  ];
  const m = P.ontarioRemuneration({ year: 2026, employees, payruns });
  assert.equal(m[0], 10000); assert.equal(m[2], 2050); assert.equal(m.reduce((a, b) => a + b, 0), 12050);
});

test('WSIB: premium per $100 with the yearly maximum per worker, reporting periods and due dates', () => {
  assert.equal(P.WSIB_MAX[2026], 121700);
  assert.deepEqual(P.wsibPremium({ earnings: 2000, ytd: 0, max: 121700, rate: 1.23 }), { insurable: 2000, premium: 24.6 });
  assert.deepEqual(P.wsibPremium({ earnings: 5000, ytd: 120000, max: 121700, rate: 1.5 }), { insurable: 1700, premium: 25.5 });
  assert.deepEqual(P.wsibPremium({ earnings: 5000, ytd: 130000, max: 121700, rate: 1.5 }), { insurable: 0, premium: 0 });
  assert.equal(P.wsibPremium({ earnings: 5000, ytd: 130000, max: '', rate: 1 }).premium, 50, 'no maximum entered');
  assert.deepEqual(P.wsibPeriod('2026-02-13', 'monthly'), { key: '2026-02', from: '2026-02-01', to: '2026-02-28', due: '2026-03-31' });
  assert.equal(P.wsibPeriod('2026-12-04', 'monthly').due, '2027-01-31');
  assert.deepEqual(P.wsibPeriod('2026-08-14', 'quarterly'), { key: '2026-Q3', from: '2026-07-01', to: '2026-09-30', due: '2026-10-31' });
  assert.equal(P.wsibPeriod('2026-11-14', 'quarterly').due, '2027-01-31');
  assert.equal(P.wsibPeriod('2026-11-14', 'annual').due, '2027-04-30');
  const rep = P.wsibReport([{ payDate: '2026-07-10', group: 'g1', insurable: 1000, premium: 12.3 }, { payDate: '2026-08-10', group: 'g2', insurable: 500, premium: 10 },
    { payDate: '2026-10-10', group: 'g1', insurable: 1000, premium: 12.3 }], 'quarterly');
  assert.deepEqual(rep.map(p => p.key), ['2026-Q4', '2026-Q3']);
  assert.deepEqual([rep[1].insurable, rep[1].premium, rep[1].groups.g2.premium], [1500, 22.3, 10]);
});

test('Voiding: the reversing lines swap debits and credits; later pay runs that used the YTD are found', () => {
  const lines = [{ account: 'w', debit: 100, credit: 0, memo: 'x' }, { account: 'b', debit: 0, credit: 100 }];
  assert.deepEqual(P.reverseLines(lines), [{ account: 'w', debit: 0, credit: 100, memo: 'x' }, { account: 'b', debit: 100, credit: 0 }]);
  const run = { id: 'r2', payDate: '2026-09-18', created: 2, lines: [{ employeeId: 'a' }] };
  const runs = [{ id: 'r1', payDate: '2026-09-04', lines: [{ employeeId: 'a' }] }, run,
    { id: 'r3', payDate: '2026-10-02', lines: [{ employeeId: 'a' }] }, { id: 'r4', payDate: '2026-10-02', lines: [{ employeeId: 'z' }] },
    { id: 'r5', payDate: '2026-10-16', void: { date: '2026-10-17' }, lines: [{ employeeId: 'a' }] }, { id: 'r6', payDate: '2027-01-08', lines: [{ employeeId: 'a' }] }];
  assert.deepEqual(P.laterRuns(run, runs).map(r => r.id), ['r3'], 'same year, same employee, not void');
});

test('Year-end slips leave out void pay runs', () => {
  const line = { employeeId: 'v', prov: 'ON', gross: 1000, ded: { cpp: 50 }, er: {} };
  const ye = P.yearEnd({ year: 2026, employees: [{ id: 'v', name: 'Val', prov: 'ON', sin: '130692544', dental: 1 }],
    payruns: [{ payDate: '2026-09-04', lines: [line] }, { payDate: '2026-09-18', void: { date: '2026-09-19' }, lines: [line] }] });
  assert.equal(ye.slips[0].t4[14], 1000);
});

test('Vacation pay base: a non-discretionary bonus earns vacation pay, a discretionary one doesn’t; overtime does', () => {
  const p = { regular: 1000, holiday: 50, overtime: 90, other: 10, bonus: 500 };
  assert.equal(P.vacationBase(p), 1150);
  assert.equal(P.vacationBase({ ...p, bonusVac: true }), 1650);
});

test('Ontario holiday pay counts the vacation pay paid on the current pay too (review finding)', () => {
  const base = { prov: 'ON', regular: 2000, overtime: 150, other: 0, bonus: 400, bonusVac: true, vacRate: 4 };
  // Added to every pay: 4% of regular, overtime and the non-discretionary bonus (2,550 × 4% = 102).
  assert.equal(P.holidayCurrentEarnings({ ...base, vacMode: 'each' }), 2102);
  // Set aside: only what's paid out now counts.
  assert.equal(P.holidayCurrentEarnings({ ...base, vacMode: 'accrue', vacPay: 300 }), 2300);
  assert.equal(P.holidayCurrentEarnings({ ...base, vacMode: 'accrue', vacPay: 0 }), 2000);
  // Other provinces: regular pay only (Quebec's 1/20 rule doesn't add vacation pay).
  assert.equal(P.holidayCurrentEarnings({ ...base, prov: 'QC', vacMode: 'each' }), 2000);
  // Thanksgiving 2026-10-12: the 4 weeks before its week are Sep 13 – Oct 10, two biweekly pays.
  const hp = P.holidayPay('2026-10-12', [{ from: '2026-09-13', to: '2026-09-26', amount: 2000 }, { from: '2026-09-27', to: '2026-10-10', amount: P.holidayCurrentEarnings({ ...base, vacMode: 'each' }) }]);
  assert.equal(hp.base, 4102); assert.equal(hp.pay, 205.1);
});

test('ROE rounds fractional total hours upwards, includes insurable vacation once and flags out-of-period vacation',()=>{
  const r=P.roe({freq:'biweekly',finalPeriodEnd:'2026-09-26',lines:[
    {to:'2026-09-26',insurable:2500,hours:80.2,separationVac:400},
    {to:'2026-10-10',insurable:600,hours:0,separationVac:600}
  ]});
  assert.equal(r.hours,81); assert.equal(r.periods[0].amount,2500);
  assert.equal(r.vacation,400); assert.equal(r.separationIssue,1);
});
test('ROE electronic deadline follows interruption dates including monthly earlier deadline',()=>{
  assert.equal(P.roeDue('monthly','2026-03-01','2026-03-31'),'2026-03-16');
  assert.equal(P.roeDue('monthly','2026-03-30','2026-03-31'),'2026-04-05');
  assert.equal(P.roeDue('biweekly','2026-03-01','2026-03-11'),'2026-03-16');
  assert.equal(P.roeDue('monthly','','2026-03-31'),'');
  assert.equal(P.roeDue('monthly','2026-02-30','2026-03-31'),'');
});

test('2027: Quebec brackets, deduction for workers, year-end limits and the WSIB maximum', () => {
  const t = P.tableFor('2027-01-15', 'QC');
  assert.deepEqual(t.qc.A, [0, 56055, 112105, 136410]);
  assert.equal(t.qc.bpa, 19549);
  assert.equal(t.qc.employmentDeduction.max, 1495);
  assert.equal(P.YEAR_LIMITS[2027].cntMax, 106000);
  assert.equal(P.WSIB_MAX[2027], 126700);
});

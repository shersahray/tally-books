# Payroll production acceptance

The reliability suite checks internal invariants, not regulatory correctness. A passing suite is not permission to use the software for live payroll.

## Independent verification
- Record the calculator version, pay date, province of employment, frequency, gross, taxable benefits, TD1 claims, year-to-date earnings and deductions, exemption flags and other inputs for each comparison.
- Obtain expected deduction amounts independently from CRA PDOC, Revenu Québec WebRAS or a published government worked example. Never derive expected values from Sumlora.
- Compare each employee and employer deduction in cents; investigate any mismatch before release. Record any documented government rounding differences explicitly.
- Prioritize Ontario and Quebec regular salary, owner-manager EI exemption, low income, multiple jobs, bonus, taxable benefits, CPP/QPP and EI/QPIP cap crossings, prior payroll and final pay.
- Treat unavailable provincial rate tables as unsupported. Confirm 2027 rates and filing specifications against their official effective dates.

## Release gates
1. CI passes on all configured platforms.
2. Government calculator comparisons are documented and reviewed.
3. Full-year payroll, journal entries, remittances, T4/RL-1 and ROE reconcile independently.
4. Official filing schemas and bank-specific direct deposit specifications pass validation.
5. Access controls, SIN/bank data protection, audit logs and backup/restore are tested.
6. Run parallel payroll with an established provider for at least two cycles, including a year-end rehearsal, and reconcile every difference.
7. Obtain approval before processing live employee payroll.

Use synthetic data in tests. Do not submit fictional information returns to government portals or transmit test payments through live banking.

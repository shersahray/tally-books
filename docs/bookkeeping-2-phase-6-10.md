# Bookkeeping 2.0 — phases 6–10, increment 1

This is a stacked development increment based on the phases 1–5 draft, not a production launch.

## Implemented slices

- **Phase 6 — working papers:** owner Review > Month-end diagnostics > Download
  working paper exports a versioned JSON snapshot containing the cutoff, company,
  revision, ledger exceptions, preparation backlog, control-account balances,
  reconciliation dates and manual checks. No payroll private records or receipt
  images are included. This is a preliminary diagnostic, not a signed-off
  engagement or final financial statements.
- **Phase 7 — payroll:** ROE total hours round upwards; insurable vacation paid
  on termination remains in PP1 and is separately reported in 17A. Out-of-period
  or inconsistent vacation is flagged for review, not silently assigned to
  PP1. Electronic deadline uses explicit interruption and pay-period-end dates;
  monthly uses the earlier applicable deadline. XML rejects unsupported old
  calculation versions, PP1 with no earnings, inconsistent dates/insurable
  separation payments and unconfirmed manual insurable separation amounts.
  Previously saved records are preserved, but older calculations must be manually
  reconciled in ROE Web; old XML is blocked. No old issued ROE is automatically
  changed. For manually entered separation amounts, the employer must verify
  they're included in final-period earnings; the exporter does not post or add
  them automatically. Payroll remains behind its existing feature flag.
- **Phase 8 — security/recovery:** owner Review > Backup preflight checks local
  portable version 1 JSON backups for required structure, duplicate IDs and
  ledger exceptions without uploading or restoring the file. Attachment metadata
  does not prove that binaries are recoverable. Access tests cover the new
  reporting endpoint; existing permissions/company-code checks are retained.
- **Phase 9 — mobile:** scoped responsive styling for review, settlement and backup
  preflight modals, including larger touch targets and horizontal table scrolling.
  This is the mobile web interface, not the separate native mobile repository.
- **Phase 10 — integration preview:** existing authenticated owner sessions may
  request GET /api/c/{companyId}/integrations/v1/profit-and-loss?from=YYYY-MM-DD&to=YYYY-MM-DD.
  Returns schemaVersion, basis, currency, units (integer CAD cents), from, to,
  revenue, costOfSales, operatingExpenses, netIncome and closed. No employee,
  customer, vendor or bank details, no write route, no new token authentication,
  no external platform credentials. No third-party access is automatically granted.

## Official ROE references

- https://www.canada.ca/en/employment-social-development/programs/ei/ei-list/ei-roe/user-requirements/appendix-a.html
- https://www.canada.ca/en/employment-social-development/programs/ei/ei-list/ei-roe/user-requirements/appendix-d.html
- https://www.canada.ca/en/employment-social-development/programs/ei/ei-list/reports/roe-guide.html

## Remaining release gates

- Working papers: independently reconcile and validate dated aging, schedules,
  review sign-off, final lock and roll-forward, including CaseWare interoperability.
  Existing early-access engagement feature remains unchanged.
- Payroll: independent PDOC/WebRAS, 2027 Quebec tables, T4/RL-1 schema and
  agency test environments, bank file tests; ROE history/draft/amendment lifecycle,
  actual insurable-hours classifications, imported history, restaurant tips,
  XML XSD plus Service Canada ROE Web demo verification.
- Security/recovery: full restore rehearsal including attachments, backup
  encryption/retention/key management, access-control and tenant-isolation audit,
  performance/load and incident recovery tests; preflight is not restore certification.
- Mobile: device/browser smoke and accessibility tests, then separately scope native
  mobile changes.
- API: scoped integration credentials, revocation, rate limits, versioning policy,
  security review and vendor sandbox validation before opening third-party access.

No live deployment, merging, government filing or real client-data changes are part of this draft.

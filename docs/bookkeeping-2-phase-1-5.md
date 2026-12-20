# Bookkeeping 2.0 — phases 1–5, increment 1

This is a **read-only** first increment, not a production-readiness certification.
No ledger writes, tax filings, automatic approvals, POS credentials or external
transmissions are added. Existing closing locks and authorization remain unchanged.

## What is available

- **Phase 1 / accounting accuracy:** Owner > Review > Month-end diagnostics:
  check dated journal entries for balance, account references, malformed dates,
  invalid amounts, duplicate IDs and insufficient lines. Trial-balance equality
  is checked alongside per-entry equality, not instead of it.
- **Phase 2 / month-end closing:** Select a cutoff; inspect bank/card statement
  coverage, bank lines waiting through cutoff, and A/R and A/P control-account
  balances. Current receipt and question queues are explicitly not historical snapshots.
  A clean diagnostic is not a close approval and cannot lock the books.
- **Phase 3 / automation:** Triage pending/unread work using the existing receipt,
  bank and client-question queues, including failed receipt reads. The existing
  approval-only automation pilot remains unchanged and off by default.
- **Phase 4 / restaurant settlement review:** Owner > Review > Settlement review.
  Paste one normalized CAD payout per row (header:
  `date,reference,sales,tax,tips,refunds,fees,net`). Sales, tax and tips are
  before refunds; refunds are the total cash reduction, fees are positive.
  Any adjustment outside that model must be reviewed manually. Use a unique
  payout reference, dates in YYYY-MM-DD and ordinary decimal amounts.
  The preview checks gross-to-net and suggests bank lines with exact amount
  within three days in the selected CAD account. Ambiguous/reused candidates
  and missing lines are exceptions. A candidate is not proof of a match.
  No data is saved; no live POS connection; no automatic tax or settlement journal.
- **Phase 5 / restaurant group reports:** Add weighted gross margin, gross profit,
  available location count and closed location count to the existing authorized
  P&L dashboard. Locked/billing-required locations are excluded. Gross margin is
  based on total COGS, not specifically food cost; combined P&L is not a formal
  consolidated financial statement and no eliminations are performed.

## Remaining acceptance gates

1. Accounting: independently reconcile onboarding, foreign currency, tax returns,
   inventory valuation and asset schedules; fix known accounting defects using
   targeted regression fixtures, review impact on existing books.
2. Closing: dated A/R and A/P aging reconciliation (including credits, deposits,
   FX and opening data), sales-tax liability reconciliation, statement differences,
   month-end cutoff, persisted checklist/sign-off with audit trail and reopen controls.
3. Automation: validate existing pilot with representative receipts and bank files;
   confidence calibration, approval safeguards, idempotency, revocation and
   restore behavior. Never auto-approve uncertain tax categories.
4. POS: document actual sample exports and mapping per provider (Square, Clover,
   Lightspeed, delivery platforms); duplicate-safe staged imports and accounting
   review, refunds/chargebacks/tax/tips/fees treatment, merchant clearing-account
   reconciliation; then authorized sandbox credentials and webhook verification.
5. Group reporting: verify against each location's posted trial balance; define
   common periods, account mapping, currency policy, ownership scope, explicit
   intercompany elimination rules, comparative reports and owner permissions.

## Testing and rollout

`node --test test/bookkeeping-intelligence.test.js` checks the pure functions
with synthetic data. Run the full repository CI, owner/client browser smoke
tests (including company switches and locked locations), and verify real
settlement samples before merging. No deployment is part of this increment.

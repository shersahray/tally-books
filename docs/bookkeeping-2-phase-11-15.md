# Bookkeeping 2.0 — Phases 11–15, increment 1

This increment is based on the merged Phases 1–10. Existing payroll, year-end, automation entitlement and other feature flags are unchanged. No migration, payment, external submission, provider connection or automatic approval is introduced.

| Phase | Implemented | Before production acceptance |
| --- | --- | --- |
| 11 — accounting quality | Month-end review includes posted account trial balance and flags duplicate/missing account IDs. Reject unsafe aggregate cent arithmetic rather than returning an inaccurate total. Working paper includes full trial balance. | Independent dated AR/AP reconciliation, actual opening data, tax, inventory, FX, payroll and year-end accountant sign-off. Review malformed entries and balances even when net is zero. |
| 12 — automation | Owner-only existing approval inbox returns deterministic blocked/stale/reviewable/decided triage, counts and age ordering. UI filters pending items. Approval, stale versions, warnings, entitlement and audit controls remain unchanged. | Benchmark with representative anonymized receipts and bank transactions, measure false positives, validate taxes and exclusions, and review human decisions. No autonomous posting. |
| 13 — restaurant edition | Normalized CAD payout report includes sales/tax/tips/refunds/fees, net, expected payout, signed and absolute variance, bank candidate IDs and status; export JSON. Forty-location aggregation fixture. | Actual POS/processor exports and provider authorization, vendor-specific adapters, bank/payout timing, refunds/tax/tip allocation, chargebacks, cash sales, clearing account reconciliation, location permissions and owner review. No live POS integration. |
| 14 — security/recovery | Restore rejects missing core collections, unsupported version, duplicate IDs and malformed collection records before clearing books; owner only. Synthetic isolated SQLite/HTTP backup and restore checks demonstrate trial-balance and journal round trip, invalid restore rollback and client denial. | Test production-equivalent infrastructure with encrypted offsite backups, attachment binaries, permissions, recovery time and recovery point objectives, incident response and penetration testing. Portable JSON is not complete disaster recovery. |
| 15 — commercial readiness | Owner-only onboarding review and downloadable checklist distinguish observed records from manual verification; no go-live approval. | Import and reconcile pilot client data, obtain accounting/privacy/access sign-off, provision billing and support, run signed desktop release and verify live deployment. |

Review tools use the currently loaded company/revision and export locally. All amounts in settlement diagnostics and trial-balance exports are integer CAD cents. Exported artifacts can include bank and ledger identifiers; keep them confidential.

## Release blocker found on main

Desktop workflow run [50684712870](https://github.com/shersahray/tally-books/actions/runs/50684712870), Windows job [156398044893](https://github.com/shersahray/tally-books/actions/runs/50684712870/job/156398044893), failed at installer build with Azure Artifact Signing HTTP 403. macOS/Linux build jobs succeeded. Keep signing enabled; the Azure administrator should verify configured account/profile names, endpoint, signing identity permissions and certificate-profile status before rerunning the Windows workflow. This PR does not alter signing, secrets or Azure resources. No live deployment or remediation is claimed.

## Acceptance checklist

- Run npm test on supported OS matrix and review the PR.
- Exercise Review > Month-end diagnostics, Settlement review and Client onboarding with a disposable company, including export buttons and role changes; exercise approval inbox queue filtering.
- Verify the backup/restore round trip in an isolated environment with real-format representative anonymized data, not production company replacement.
- Confirm statutory payroll and filing specifications and real test submissions independently; earlier payroll gates remain in place.
- Retain feature flags; do not release client payroll, auto-posting or production integrations on the strength of synthetic tests.

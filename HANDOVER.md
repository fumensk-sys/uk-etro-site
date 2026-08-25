# UK ETRO Stage 3 Handover

## Authoritative state
- Branch: `release/uketro-stage2-full`
- sourceCommit: `817e686486f6144e9b42d7cd409f8826cc54a07f`
- Production: release `20260827-stage3` on green:3002, nginx `uketro-20260827-stage3.conf`
- Rollback: blue:3001 `20260826-stage2` + `uketro-20260826-stage2.conf`; static `20260824-1645-final-public`

## Safety
- No db push/seed. TEST_USERS_LOCAL never in Git.
- Never print secrets.

## Flags live
true: helpdesk, adminProperties, documents, reports, ratings, excelExport
false: landlord, oneC, sbis, webhooks, dragAndDrop, meters, settings

## SMTP
Not configured — skip in journal, not fake success.

See `docs/PRODUCTION-RELEASE-EVIDENCE.md`.

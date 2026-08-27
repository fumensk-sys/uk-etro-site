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


## LIVE 2026-08-25 stage5
Production: 20260829-stage5 green:3002. Rollback: 20260828-stage4 blue:3001. sourceCommit 2971c96. Catalog 7/7/85 public (R1). ADMIN_DOCUMENTS=true. SMTP skip.

## LIVE 20260830-stage6
blue:3001. Catalog public=6. Leads inbox on. SMTP skip.

## LIVE 20260831-stage7
green:3002. Client remarks C1–C6. R4 SMTP blocked.

PDF ADMIN-GUIDE пересобран для stage7 (31470ef). Transfer ZIP перезаписан в arhive_240826.

## LIVE 20260901-stage8
blue:3001. M1 thumbs public URLs. M2 320 layouts. R4 still parked.

## LIVE 20260902-stage9
green:3002. TZ 4.2 history+comments always visible. R4 parked.

## LIVE 20260903-stage10
blue:3001. Tenant lifecycle L1–L4. Rollback stage9 green.

## LIVE 20260904-stage11
green:3002. F1–F4 leads/templates. Rollback stage10 blue.

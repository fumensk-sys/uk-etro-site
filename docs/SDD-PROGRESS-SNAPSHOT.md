# UK ETRO Stage 3 — progress snapshot

- Branch: `release/uketro-stage2-full`
- sourceCommit: `b5bc61f`
- Production: `20260916-stage12-r1` blue:3001 LIVE
- Rollback: green:3002 `20260904-stage11` warm
- Migrations: 9 repository / 9 production / 0 pending
- Next: none unless owner GO

## 20260829-stage5
C1 contract binding, C2 PDF replace, C3 home metrics 2020. Live green:3002. Tests 232/232.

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

## LIVE 20260916-stage12-r1
blue:3001. B1–B5 live PASS; 297/297 tests; external live/ready and 320px CDP PASS. Rollback stage11 green. ROY acceptance SHA-256 `0acad5af81e93c14d1784b59aae8083890b76f353322e47dd98936e895add40f`.

# UK ETRO Stage 3 Handover

**Trigger:** read this file before cabinet, DB, Nginx or production work.

## Authoritative state
- Worktree: `D:\Терре\САЙТ УК ЭТРО\work\github-main\.worktrees\uketro-stage1-prod-20260824`
- Branch: `release/uketro-stage2-full`
- Code commits: G1 `1f3a942`, G2 `305902a`, G3 `b3ebaad`, B2 `c3639ad`, B4 `29a6a74`, B5 `49b35d4`
- Production at G1–G3 start: `20260826-stage2` on blue:3001; green:3002 warm rollback
- Do not infer completion from chat memory

## Safety
- No local PostgreSQL/Docker/foreign ports
- Production: committed migrations + `prisma migrate deploy` only
- `TEST_USERS_LOCAL.txt` never in Git/build/transfer
- Never print secrets, cookies, tokens, connection strings

## In this delivery
- G1 helpdesk premises reference
- G2 user edit + premise binding (`Premise.tenantId`)
- G3 admin properties + private photos
- B2 tenant PDF documents
- B4 reports / Excel / ratings UI
- B5 mail events with honest SMTP skip
- Flags for slot env: HELPDESK, ADMIN_PROPERTIES, DOCUMENTS, REPORTS, RATINGS, EXCEL_EXPORT
- Closed: landlord, 1C, SBIS, webhooks, drag-and-drop, meters, tenant/admin settings

## Migrations to deploy
- `20260826000200_stage2_documents`
- `20260826000300_premise_tenant_binding`

## Rollback
Keep previous slot warm. Nginx symlink back. Do not delete catalog 7/7/85.

## Next
Quality gate then one stage3 deploy cycle on explicit GO (this command includes it).

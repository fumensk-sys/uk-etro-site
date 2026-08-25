# UK ETRO Stage 3 — progress snapshot

## Identity
- Branch: `release/uketro-stage2-full`
- Worktree: uketro-stage1-prod-20260824

## Last safe state (code)
| Block | Commit | Status |
|---|---|---|
| G1 premises | `1f3a942` | accepted |
| G2 user edit | `305902a` | accepted |
| G3 properties | `b3ebaad` | accepted |
| B2 documents | `c3639ad` | accepted |
| B4 reports/excel/ratings | `29a6a74` | accepted |
| B5 email | `49b35d4` | accepted |
| B6 docs | this commit | in progress |
| Stage3 deploy | — | pending gate |

## Flags (slot, after deploy)
true: helpdesk, adminProperties, documents, reports, ratings, excelExport
false: landlord, oneC, sbis, webhooks, dragAndDrop, complexEmail, meters,
tenantNotifications, tenantSettings, adminSettings, adminDocuments

## Production
Untouched in this docs commit. Live was 20260826-stage2 / blue:3001.

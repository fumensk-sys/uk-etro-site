# UK ETRO Stage 1 Production Handover

**Trigger:** read this file before resuming personal-cabinet, authentication,
database, deployment, Nginx, or production work for `uketro.ru`.

## Authoritative state

- Base: `release/uk-etro-acceptance` at
  `18d7e1a4552b1dbc83a040fa0ee2897dc46ea7a1`.
- Working branch: `release/uketro-stage1-prod-20260824`.
- Worktree:
  `D:\Терре\САЙТ УК ЭТРО\work\github-main\.worktrees\uketro-stage1-prod-20260824`.
- Approved design:
  `docs/superpowers/specs/2026-08-24-uketro-stage1-production-design.md`.
- Execution plan:
  `docs/superpowers/plans/2026-08-24-uketro-stage1-production.md`.

The design is binding. The plan is its implementation argument. If they
conflict, follow the design and record a ruling in committed handover evidence;
the local SDD ledger is supporting controller state, not the sole authority.

## Safety invariants

- Leave every local PostgreSQL, Docker workload, process and occupied port
  untouched.
- Do not run local migrations or connect to an unverified local database.
- Inventory the remote server before creating a remote role/database or
  selecting a loopback port.
- Keep the current static site live until the candidate passes every gate.
- Production uses committed migrations plus `prisma migrate deploy`; never
  `prisma db push` or demo seed.
- Keep `D:\Терре\САЙТ УК ЭТРО\TEST_USERS_LOCAL.txt` outside Git, build and
  deployment artifacts.
- Never print secrets, passwords, cookie values, reset tokens or the earlier
  server password into logs, commits, reports or chat.

## Completed before application implementation

- Contract/TЗ visually audited on all 13 pages; source SHA-256:
  `F6F497E9AD2C925B3FEAD0FFE0D9B807E3EE0EB276917601366358DE7E901082`.
- Stage-1 scope explicitly approved by the owner.
- Dynamic candidates audited; `18d7e1a` selected, `afd12e5` rejected as
  production base.
- Live public check: `/`, `/login/`, `/dashboard/` are currently static;
  `/api/auth/login` is absent.
- Isolated worktree created from exact base.
- `npm ci` and `npm run prisma:generate` completed in the worktree only.
- Baseline: `npm test` 30/30 pass; `npm run typecheck` pass;
  `npm run lint` pass. Baseline test output includes one expected SMTP
  not-configured informational line.
- Real-catalog provenance fixed at Jhon SQLite SHA-256
  `2F021F557A4CC07B5B36C1EB25B76BD6FBD946831600624A57D9DEAEB639639F`;
  the production candidate is exactly 7 buildings/7 premises/85 photos, not
  the current 10 demo + 7 real static cards. The importer/manifest is Task 7.
- TЗ §7 transfer requirements were rechecked: ADMIN-GUIDE.pdf, a ZIP containing
  source plus verified Git history, restored test-data dump, `.env.example` and
  Deploy Guide are mandatory.
- P0 design/plan artifacts committed as
  `ad49453cfeaf8fdc7bff21c02e7f2ac498ac483a`; final bounded review reported no
  remaining Critical finding, and its two Important findings (execute bits and
  `.env.example` packaging exception) were corrected before this handover.
- No application implementation, local DB, port, Docker or remote mutation
  had occurred when this handover was created.

## External approvals and contractual limitation

- Catalog 17→7 and manifest SHA-256
  `645A2FC9C6A221D2852DF4935839BDB3C205F09205515A265CDD4AFD7BF7E81B` are
  approved. P2 is closed. See `docs/CATALOG-OWNER-APPROVAL-20260824.md`.
- Variant A authorizes the intermediate technical publication. The final Act
  remains `BLOCKED_EXTERNAL` until a written Stage-1 / limited-EMPLOYEE-without-
  Helpdesk protocol exists. That protocol does not block Task 9 packaging.
- Publication, SSH, Nginx switching and remote migrate deploy remain stopped
  until a separate Task 10 command.

## Stop point

Current safe step: Task 9 handover documents. Portable ledger:
`docs/SDD-PROGRESS-SNAPSHOT.md`. Evidence before packaging:
`docs/PRODUCTION-RELEASE-EVIDENCE.md`. Test-data dump procedure:
`docs/DB-DUMP-TEST-DATA.md` (`NOT_RUN`). Application tasks completed: 8;
Task 9 documents are in this commit. Gate: P2 closed; P3 opens only after
the exact-commit source/history/transfer/assets artifacts exist outside Git.
Next authorized command: a separate owner command for Task 10. Remote
changes not yet made: server inventory, SSH, Nginx switch, migrate deploy,
publication. Production mutations: none. Local PostgreSQL/Docker/ports:
none. Static `https://uketro.ru` remains the live rollback. The contractual
Act remains `BLOCKED_EXTERNAL`.

## Recovery protocol

1. Run `git status --short --branch` and `git log -5 --oneline` in the
   worktree.
2. Read design, plan and this handover.
3. Read committed `HANDOVER.md` and, once created,
   `docs/SDD-PROGRESS-SNAPSHOT.md`. If this working tree still has it, also read
   `.superpowers/sdd/2026-08-24-uketro-stage1-production/progress.md` as local
   execution detail only; it is intentionally excluded from Git/artifacts.
4. Trust committed state and the portable progress snapshot over conversational
   memory. Never infer completion solely from the ignored ledger.
5. If resources are insufficient, commit only a coherent safe state, keep
   dynamic routes disabled, update this file with evidence and stop.

## Production publication gate

Publication is authorized by the owner, but switch Nginx only after:

1. remote read-only inventory;
2. backups;
3. isolated production and non-production acceptance PostgreSQL roles/databases;
4. owner-approved seven-record catalog manifest and verified asset bundle;
5. exact-source/history artifact checksums and strict quality gate;
6. `prisma migrate deploy` plus catalog import/reconciliation;
7. inactive-slot `live`/`ready`, role/security and remote visual smoke;
8. `nginx -t`;
9. external smoke;
10. documented rollback and re-promotion check.

# Stage-1 production release evidence

Statuses used here:

- `VERIFIED` — confirmed by a command, a committed file, or a hash
- `BLOCKED_EXTERNAL` — needs an owner/customer action outside this worktree
- `NOT_RUN` — not executed yet

This file is written before packaging. Artifact path and SHA-256 fields stay
`NOT_RUN` until the post-commit Step 5. Task 10 may later add a distinct
`evidenceCommit` after a server action; it must keep `sourceCommit` and the
external artifact hashes unchanged.

## Identity

- Branch: `release/uketro-stage1-prod-20260824` — `VERIFIED`
- Recorded-at HEAD (clean tree before this handover commit):
  `763e6f7c3495e50a42c2984c802c72abd96e73bf` — `VERIFIED`
- Base commit: `18d7e1a4552b1dbc83a040fa0ee2897dc46ea7a1` — `VERIFIED`
- Catalog approval: `docs/CATALOG-OWNER-APPROVAL-20260824.md` — `VERIFIED`
- Catalog manifest SHA-256:
  `645A2FC9C6A221D2852DF4935839BDB3C205F09205515A265CDD4AFD7BF7E81B` — `VERIFIED`
- Provenance SQLite SHA-256:
  `2F021F557A4CC07B5B36C1EB25B76BD6FBD946831600624A57D9DEAEB639639F` — `VERIFIED`
- Working tree at recorded-at HEAD: clean — `VERIFIED`
- Isolated worktree:
  `D:\Терре\САЙТ УК ЭТРО\work\github-main\.worktrees\uketro-stage1-prod-20260824`

## Quality gate on recorded-at HEAD

- `npm test`: 186/186 pass — `VERIFIED`
- `npm run typecheck`: exit 0 — `VERIFIED`
- `npm run lint`: exit 0 — `VERIFIED`
- `npm run build`: exit 0, `output: standalone`, no `ignoreBuildErrors` — `VERIFIED`
- Windows `package:standalone` is quality evidence only and is not a Linux
  runtime — `VERIFIED` by Task 8 note

## Schema and flags

- Canonical migration: `20260824000100_stage1_auth_security` — `VERIFIED`
- Demo seed file: absent — `VERIFIED`
- All seventeen `UKETRO_FEATURE_*` keys in `.env.example` are `false` — `VERIFIED`
- JWT secret is absent from `.env.example` and runtime validation — `VERIFIED`

## Artifacts (before Step 5)

- `sourceCommit`: `NOT_RUN`
- Source bundle path: `NOT_RUN`
- Source bundle SHA-256: `NOT_RUN`
- History bundle path: `NOT_RUN`
- History bundle SHA-256: `NOT_RUN`
- Transfer ZIP path: `NOT_RUN`
- Transfer ZIP SHA-256: `NOT_RUN`
- Catalog assets bundle path: `NOT_RUN`
- Catalog assets bundle SHA-256: `NOT_RUN`
- External directory: `D:\Терре\САЙТ УК ЭТРО\arhive_240826`

## External blockers

- SMTP: absent. Password reset returns `503 SMTP_NOT_CONFIGURED` — `VERIFIED`
  in source. Live mail delivery is `BLOCKED_EXTERNAL`.
- Written Stage-1 / limited-EMPLOYEE-without-Helpdesk protocol: `BLOCKED_EXTERNAL`
  for the final Act. It does not block the authorized intermediate technical
  publication and does not block Task 9 packaging.
- Server inventory, SSH, Nginx switch, remote `migrate deploy`, publication:
  `NOT_RUN` and not authorized by the current owner command.

## Remote mutations

- Production: none — `VERIFIED` (no SSH, no publish)
- Local PostgreSQL / Docker / ports: none — `VERIFIED`

# Stage-1 production release evidence

Statuses used here:

- `VERIFIED` — confirmed by a command, a committed file, or a hash
- `BLOCKED_EXTERNAL` — needs an owner/customer action outside this worktree
- `NOT_RUN` — not executed yet

`sourceCommit` is immutable. This file may later be updated by a distinct
Task 10 `evidenceCommit` after a server action; that later commit must keep
`sourceCommit` and the external artifact hashes unchanged.

## Identity

- Branch: `release/uketro-stage1-prod-20260824` — `VERIFIED`
- sourceCommit:
  `611a69ce9d09d255b7ed0083ccef36d70a87ef6d` — `VERIFIED`
- Base commit: `18d7e1a4552b1dbc83a040fa0ee2897dc46ea7a1` — `VERIFIED`
- Catalog approval: `docs/CATALOG-OWNER-APPROVAL-20260824.md` — `VERIFIED`
- Catalog manifest SHA-256:
  `645A2FC9C6A221D2852DF4935839BDB3C205F09205515A265CDD4AFD7BF7E81B` — `VERIFIED`
- Provenance SQLite SHA-256:
  `2F021F557A4CC07B5B36C1EB25B76BD6FBD946831600624A57D9DEAEB639639F` — `VERIFIED`
- Tree at sourceCommit: clean — `VERIFIED`

## Quality gate on sourceCommit

- `npm test`: 186/186 pass — `VERIFIED`
- `npm run typecheck`: exit 0 — `VERIFIED`
- `npm run lint`: exit 0 — `VERIFIED`
- `npm run build`: exit 0 — `VERIFIED`

## Schema and flags

- Canonical migration: `20260824000100_stage1_auth_security` — `VERIFIED`
- Demo seed file: absent — `VERIFIED`
- All seventeen `UKETRO_FEATURE_*` keys in `.env.example` are `false` — `VERIFIED`

## Artifacts (outside Git)

Directory: `D:\Терре\САЙТ УК ЭТРО\arhive_240826`

- Source bundle:
  `uketro-source-611a69ce9d09d255b7ed0083ccef36d70a87ef6d.src.zip`
  SHA-256 `74194508364DC8DD5ABEDF05768E76DE569B633E6C480420E662A07B0BA97A7D`
  — `VERIFIED` (`git archive` of sourceCommit)
- History bundle: `uketro-history.bundle`
  SHA-256 `64B504FF5DF3B0486FD9AF17496FAB8F9912C1E4A30FFB9505589DDFD6445A88`
  — `VERIFIED` (`git bundle verify` from the worktree)
- Transfer ZIP:
  `uketro-source-611a69ce9d09d255b7ed0083ccef36d70a87ef6d.zip`
  SHA-256 `94BCEAB72B2554CF3225AB2A7EAC80150BEC72338DDB4F76C6E5E46203175A2B`
  — `VERIFIED` (expanded `source/`, `history/uketro-history.bundle`, `MANIFEST.sha256`)
- Catalog assets bundle: `uketro-catalog-assets-20260824.zip`
  SHA-256 `DD13955441FCD6280E87D71730854F5150FA26496E1EFFF7D0B0EBB487B7DB04`
  — `VERIFIED` (85 files, 167864546 bytes, TSV hashes)

History note: this object store is shallow (44 commits, imported root
`1f2d730`). Direct `git clone` of the bundle fails on the missing parent of
that imported root. Clone of a pack unpacked from the same bundle with a
shallow boundary equals sourceCommit and the expanded source tree (366/366
files, 0 hash mismatches) — `VERIFIED`. History was not rewritten.

## Secret scan

- Reachable tree: no private keys, no live connection strings — `VERIFIED`
- Reachable history: only historical `.env.example` placeholder names — `VERIFIED`
- Transfer ZIP: no `.env`, no extra `.env.*`, no test-user file, no seed — `VERIFIED`

## External blockers

- SMTP: absent. Password reset returns `503 SMTP_NOT_CONFIGURED` — `VERIFIED`
  Live mail delivery is `BLOCKED_EXTERNAL`.
- Written Stage-1 / limited-EMPLOYEE-without-Helpdesk protocol: `BLOCKED_EXTERNAL`
  for the final Act only.
- Server inventory, SSH, Nginx switch, remote migrate deploy, publication:
  `NOT_RUN` and not authorized.

## Remote mutations

- Production: none — `VERIFIED`
- Local PostgreSQL / Docker / ports: none — `VERIFIED`

# Production Stage 1

For any task involving the UK ETRO personal cabinet, authentication,
PostgreSQL, files, deployment, Nginx or `uketro.ru`, read `HANDOVER.md` first.
It points to the approved design, executable plan, exact base commit, current
stop point and recovery evidence. Portable status is
`docs/SDD-PROGRESS-SNAPSHOT.md`.

Preserve the safety invariants in `HANDOVER.md`. In particular, use only the
isolated worktree named there and leave all local databases, Docker workloads,
processes and occupied ports untouched.

# Production release evidence — 20260904-stage11

- sourceCommit: `af5218ba1da372ba09f76d2d0e1b221eda4ed1e2`
- live: `20260904-stage11` green:3002; rollback: `20260903-stage10` blue:3001
- nginx SHA-256 `17959905be1500f1357a79525b329d5841fdcba8207739a350d3c9af3fb69e67`
- F1: id was Request isPlanned=true; TENANT surface-only caused FEATURE_DISABLED for staff; tenant list hides planned; staff /dashboard/requests/:id → /admin/requests/:id
- F3 convert 201 + isPlanned task. Migration lead.requestId both DBs.
- Disk: cleaned old staging before Linux build (ENOSPC). Live/rollback kept.
- rollback: `ln -sfn /etc/nginx/sites-available/uketro-20260903-stage10.conf /etc/nginx/sites-enabled/uketro.ru && systemctl reload nginx`; current → slots/blue/runtime

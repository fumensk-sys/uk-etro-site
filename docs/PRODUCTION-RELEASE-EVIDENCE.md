# Production release evidence — 20260903-stage10

- sourceCommit: `e3103b3b94ad3292d3667e99d442832c114cf42a`
- live: `20260903-stage10` blue:3001; rollback: `20260902-stage9` green:3002
- nginx SHA-256 `e400a07cfc06adde5b526be88a1063cca96de69d486f2f405681c5160c99b809`
- Audit: create form had no premise/contract; POST ignored bind; no `/admin/users/[id]`; PUT occupancy did not set FREE/OCCUPIED; dashboard had no unbound phone.
- Candidate e2e: unbound 201+zero-state; bound 201+premiseId+request 201; employee users/reports 404, requests 200.
- No new migrations. R4 parked.
- rollback: `ln -sfn /etc/nginx/sites-available/uketro-20260902-stage9.conf /etc/nginx/sites-enabled/uketro.ru && systemctl reload nginx`; current → slots/green/runtime

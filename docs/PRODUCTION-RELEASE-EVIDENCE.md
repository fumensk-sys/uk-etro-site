# Production release evidence — 20260902-stage9

- sourceCommit: `7e93dea24f0eda1e4774fb9cf55fb3b879f8a1df`
- live: `20260902-stage9` green:3002; rollback: `20260901-stage8` blue:3001
- nginx SHA-256 `17959905be1500f1357a79525b329d5841fdcba8207739a350d3c9af3fb69e67`
- Root: heading was «Заявки» not «История заявок»; `/admin/requests` exact hid `/admin/requests/[id]`; EMPLOYEE API used authorId.
- Candidate: tenant zero-state shows «История заявок»; comments 201 both sides (n=2); employee card 200.
- R4 parked. No new migrations.
- rollback: `ln -sfn /etc/nginx/sites-available/uketro-20260901-stage8.conf /etc/nginx/sites-enabled/uketro.ru && systemctl reload nginx`; current → slots/blue/runtime

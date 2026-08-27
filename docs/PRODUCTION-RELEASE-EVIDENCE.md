# Production release evidence — 20260901-stage8

- sourceCommit: `2c8ed386e1bfe0eeb1cc802f2f87e9e5ce3990f4`
- live: `20260901-stage8` blue:3001; rollback: `20260831-stage7` green:3002
- nginx SHA-256 `e400a07cfc06adde5b526be88a1063cca96de69d486f2f405681c5160c99b809`
- M1: editor publicSrc `/properties/object-*` (8/8 image 200). Root was `/api/admin/properties/:id/photos/:photoId` 404 vs catalog URL.
- M2: 320 grids/selects `w-full` + `grid-cols-1/2`; img max-width 100%. Chromium scrollWidth not run (no headless); markup contract tests green.
- R4 parked (owner LVS); no mail code this cycle.
- rollback: `ln -sfn /etc/nginx/sites-available/uketro-20260831-stage7.conf /etc/nginx/sites-enabled/uketro.ru && systemctl reload nginx`; current → slots/green/runtime

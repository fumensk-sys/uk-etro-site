# Production release evidence — 20260827-stage3

- sourceCommit: `817e686486f6144e9b42d7cd409f8826cc54a07f`
- evidenceCommit: `c4feaa44fdd6c4adc1174d6fc67cf67b94ed5dbd`
- release: `20260827-stage3`
- slot: green / `127.0.0.1:3002`
- nginx enabled: `uketro-20260827-stage3.conf`
- nginx SHA-256: `17959905be1500f1357a79525b329d5841fdcba8207739a350d3c9af3fb69e67`
- live SHA-256 (rollback conf): `e400a07cfc06adde5b526be88a1063cca96de69d486f2f405681c5160c99b809`
- rendered template SHA-256 (not installed): `3aa79917129a324a6abeeff76a00d1390be8d9e56adda82d7b9b977f06ee42db`
- current: `/var/www/uketro-app/slots/green/runtime`
- static rollback: `/var/www/uketro/releases/20260824-1645-final-public` (untouched)
- blue:3001 still running `20260826-stage2` (warm rollback)
- catalog-assets reused: `/var/lib/uketro/catalog-assets/20260824`
- migrations: `20260826000200_stage2_documents`, `20260826000300_premise_tenant_binding` on `uketro_prod` and `uketro_accept_20260825` (status up to date)
- flags in green.env: HELPDESK, ADMIN_PROPERTIES, DOCUMENTS, REPORTS, RATINGS, EXCEL_EXPORT = true
- SMTP: not configured (honest skip)
- backups: `/var/backups/uketro-accept-20260827-stage3.dump`; restore-test 8/8/85 then dropped
- SSH: key `uketro-agent` BatchMode

Rollback:
```
ln -sfn /etc/nginx/sites-available/uketro-20260826-stage2.conf /etc/nginx/sites-enabled/uketro.ru && systemctl reload nginx
ln -sfn /var/www/uketro-app/slots/blue/runtime /var/www/uketro-app/current
```
Do not stop green unless asked.

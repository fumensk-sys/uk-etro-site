# Production release evidence — 20260829-stage5

- sourceCommit: `2971c964c2163e1801d5d55dacb37a47756f4991`
- evidenceCommit: `970a714d524ddf76322af826f78869d5d6da9094`
- branch: `release/uketro-stage2-full`
- live: `20260829-stage5` green:3002 `uketro@green`
- rollback: `20260828-stage4` blue:3001 (warm)
- nginx: `/etc/nginx/sites-available/uketro-20260829-stage5.conf`
  SHA-256 `17959905be1500f1357a79525b329d5841fdcba8207739a350d3c9af3fb69e67`
  (port 3002; catalog-assets `/var/lib/uketro/catalog-assets/20260824` reused)
- static public tree not touched: `/var/www/uketro/releases/20260824-1645-final-public`
- migrations: `20260829000100_stage2_contracts` applied on uketro_prod and uketro_accept_20260825; status up to date. No db push.
- flags (slot green.env): HELPDESK, ADMIN_PROPERTIES, ADMIN_DOCUMENTS, DOCUMENTS, REPORTS, RATINGS, EXCEL_EXPORT = true
- production graph: Building=7 Premise=7 Photo=85; Smoke rows=0
- SMTP: still skipped without credentials (honest skip)
- acceptance dump: `/var/backups/uketro-accept-20260829-stage5.dump` (restore-test 19 tables, 2 contracts, then dropped)
- rollback: `ln -sfn /etc/nginx/sites-available/uketro-20260828-stage4.conf /etc/nginx/sites-enabled/uketro.ru && systemctl reload nginx`; current → slots/blue/runtime

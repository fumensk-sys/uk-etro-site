# Production release evidence — 20260830-stage6

- sourceCommit: `e3c44b9b4bdedca5fc7e3140d6a3b52827ae136b`
- evidenceCommit: `aa766b170d3c50dd2ae07af032bc1a0801ade076`
- live: `20260830-stage6` blue:3001; rollback: `20260829-stage5` green:3002
- nginx: `/etc/nginx/sites-available/uketro-20260830-stage6.conf`
  SHA-256 `e400a07cfc06adde5b526be88a1063cca96de69d486f2f405681c5160c99b809`
- catalog-assets `/var/lib/uketro/catalog-assets/20260824` reused; static 20260824 not touched
- migration `20260830000100_stage2_leads` on both DBs, up to date. No db push.
- flags +LEADS=true. SMTP skip sync (no transport). NDJSON import counts only (imported=4).
- live graph: Building=7 Premise=7 (public non-archived=6) Photo=85
- owner archive `cmslcffwc006vdfco0oynwmqu` remains reversible; import revision 7/7/85 unchanged
- L1 timings: before POST ~1.55s; after handler 0.15s/0.03s (localhost); external TLS POST 1.22s
- rollback: `ln -sfn /etc/nginx/sites-available/uketro-20260829-stage5.conf /etc/nginx/sites-enabled/uketro.ru && systemctl reload nginx`; current → slots/green/runtime

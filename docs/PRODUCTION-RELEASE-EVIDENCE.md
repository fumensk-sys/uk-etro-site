# Production release evidence — 20260831-stage7

- sourceCommit: `eb2553dd07cdfe9535a129910e894972ceef02a2`
- evidenceCommit: (pin after this file is committed)
- live: `20260831-stage7` green:3002; rollback: `20260830-stage6` blue:3001
- nginx SHA-256 `17959905be1500f1357a79525b329d5841fdcba8207739a350d3c9af3fb69e67`
- migration `20260831000100_user_last_seen` both DBs. No db push.
- R4 BLOCKED_EXTERNAL: SMTP still skip; see docs/SMTP-ACTIVATION.md
- rollback: `ln -sfn /etc/nginx/sites-available/uketro-20260830-stage6.conf /etc/nginx/sites-enabled/uketro.ru && systemctl reload nginx`; current → slots/blue/runtime

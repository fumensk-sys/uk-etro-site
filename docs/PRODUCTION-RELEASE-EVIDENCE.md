# Production release evidence — 20260831-stage7

- sourceCommit: `eb2553dd07cdfe9535a129910e894972ceef02a2`
- evidenceCommit: `0d5da95e0fcbc7e662f04b8d0d708e19d850f1bb`
- live: `20260831-stage7` green:3002; rollback: `20260830-stage6` blue:3001
- nginx SHA-256 `17959905be1500f1357a79525b329d5841fdcba8207739a350d3c9af3fb69e67`
- migration `20260831000100_user_last_seen` both DBs. No db push.
- R4 BLOCKED_EXTERNAL: SMTP still skip; see docs/SMTP-ACTIVATION.md
- rollback: `ln -sfn /etc/nginx/sites-available/uketro-20260830-stage6.conf /etc/nginx/sites-enabled/uketro.ru && systemctl reload nginx`; current → slots/blue/runtime

- ADMIN-GUIDE.pdf rebuilt from ADMIN-GUIDE.md + SMTP-ACTIVATION.md (3 pages).
  PDF SHA-256 `08C9D973FD35EA6A0C5B3DB3C8E859420168B29B05FDEBB2C43E5129ACAD0B85`
- transfer ZIP: `D:\Терре\САЙТ УК ЭТРО\arhive_240826\uketro-stage7-20260831-transfer.zip`
  SHA-256 of the package is in `MANIFEST.sha256` inside the ZIP and in the operator report.

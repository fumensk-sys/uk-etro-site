# УК «ЭТРО»: Timeweb IP preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Развернуть проверенную ветку на сервере Timeweb как безопасный IP-предпросмотр и подготовить переход на `uk-etro.ru`/HTTPS после настройки DNS в NIC.RU.

**Architecture:** Ubuntu запускает Node.js 22 от пользователя `etro`; Nginx принимает HTTP/HTTPS и проксирует только на `127.0.0.1:3001`. PostgreSQL слушает loopback, uploads и backups живут вне каталога release, а `/opt/uk-etro/current` указывает на неизменяемую версию.

**Tech Stack:** Ubuntu 26.04, Node.js 22, PostgreSQL, Nginx, systemd, UFW, Prisma Migrate, Certbot.

**Spec:** `docs/superpowers/specs/2026-08-20-uk-etro-acceptance-release-design.md`

## Global Constraints

- Работать только с указанным сервером Timeweb; не запускать локальные БД и локальные порты.
- Не публиковать `3001` или `5432`; наружу разрешаются только `22`, `80`, `443`.
- До DNS IP является preview без TLS, а не итоговой средой для реальных учётных данных.
- Секреты генерируются и хранятся только на сервере в `/etc/uk-etro/app.env` с правами `0600`.
- Перед каждой изменяющей операцией фиксировать hostname, listeners, свободное место и статус служб.
- Каждое обновление имеет database/uploads backup и заканчивается service, port и HTTP smoke-проверками.

## File Structure

- Create: `deploy/systemd/uk-etro.service`
- Create: `deploy/systemd/uk-etro-backup.service`
- Create: `deploy/systemd/uk-etro-backup.timer`
- Create: `deploy/nginx/uk-etro-preview.conf`
- Create: `deploy/nginx/uk-etro-domain.conf`
- Create: `deploy/scripts/uk-etro-backup`
- Modify: `docs/DEPLOY.md`, `docs/ACCEPTANCE-CHECKLIST.md`

### Task 1: Write versioned service, Nginx and backup artifacts

**Files:**
- Create: all files in `deploy/` above
- Test: `systemd-analyze verify`, `nginx -t` on the target server

**Interfaces:**
- Produces: `uk-etro.service`, running `/usr/bin/npm run start` under `etro`.
- Produces: `uk-etro-backup.timer`, scheduled daily at 03:20.

- [ ] **Step 1: Write the service unit**

```ini
[Unit]
Description=UK ETRO Next.js application
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=etro
Group=etro
WorkingDirectory=/opt/uk-etro/current
EnvironmentFile=/etc/uk-etro/app.env
ExecStart=/usr/bin/npm run start
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/uk-etro/uploads

[Install]
WantedBy=multi-user.target
```

- [ ] **Step 2: Write the IP Nginx host**

```nginx
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name 147.45.215.99 _;
    client_max_body_size 32m;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
    }
}
```

Create the matching domain host with `server_name uk-etro.ru www.uk-etro.ru;`; do not enable it until DNS resolves.

- [ ] **Step 3: Write backup unit, timer and script**

The service calls `/usr/local/sbin/uk-etro-backup`; the timer has `OnCalendar=*-*-* 03:20:00`, `Persistent=true`, and `Unit=uk-etro-backup.service`. The script must run `pg_dump --format=custom` using `$DATABASE_URL`, archive `/var/lib/uk-etro/uploads`, and remove files older than fourteen days.

- [ ] **Step 4: Validate artifacts before activation**

Install units and Nginx config with `install -m 0644`, install backup script with `install -m 0750`, then run:

```bash
systemd-analyze verify /etc/systemd/system/uk-etro.service
nginx -t
```

Expected: both commands exit 0 before enabling a unit.

- [ ] **Step 5: Commit**

```powershell
git add deploy
git commit -m "ops: add Timeweb service and preview configuration"
```

### Task 2: Bootstrap server OS, packages and firewall

**Files:**
- Modify: server package, service, UFW and filesystem state only
- Test: `ss -ltnp`, `systemctl is-active`, `ufw status numbered`

**Interfaces:**
- Produces: Node 22, Nginx, PostgreSQL, UFW and user `etro`.

- [ ] **Step 1: Record pre-change state**

Run remotely:

```bash
hostnamectl --static
uname -srm
ss -ltnp
df -h /
free -h
systemctl is-active nginx postgresql
```

Expected: no listener uses `80`, `443`, `3001` or `5432`.

- [ ] **Step 2: Install supported packages**

Run remotely as root:

```bash
apt-get update
apt-get install -y ca-certificates curl gnupg nginx postgresql postgresql-contrib ufw
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
node --version
npm --version
```

Expected: Node reports major version 22.

- [ ] **Step 3: Create application directories**

Run:

```bash
useradd --system --create-home --home-dir /home/etro --shell /usr/sbin/nologin etro
install -d -o etro -g etro -m 0750 /opt/uk-etro/releases /var/lib/uk-etro/uploads
install -d -o root -g root -m 0700 /etc/uk-etro /var/backups/uk-etro
```

- [ ] **Step 4: Enable only required inbound rules**

Run:

```bash
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
ufw status numbered
```

Expected: no public rule exists for `3001` or `5432`.

- [ ] **Step 5: Record evidence**

Add hostname, Node version, firewall and listeners to `docs/ACCEPTANCE-CHECKLIST.md`, then commit it with `git commit -m "docs: record Timeweb bootstrap evidence"`.

### Task 3: Create closed PostgreSQL and production environment

**Files:**
- Create on server: `/etc/uk-etro/app.env`
- Test: `pg_isready`, `ss -ltnp`, `stat`

**Interfaces:**
- Produces: database `uk_etro`, role `etro_app`, PostgreSQL loopback only, 0600 environment file.

- [ ] **Step 1: Verify database listener before creating data**

Run:

```bash
systemctl enable --now postgresql
ss -ltnp | grep postgres || true
sudo -u postgres psql -Atqc "SHOW listen_addresses"
```

Expected: port 5432 is not bound to the public interface.

- [ ] **Step 2: Create database role and database**

Run as root; do not print the variable:

```bash
db_password=$(openssl rand -hex 32)
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE ROLE etro_app LOGIN PASSWORD '${db_password}'"
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE uk_etro OWNER etro_app"
```

- [ ] **Step 3: Generate root-only environment file**

Generate a random JWT secret. Write exactly these non-secret keys plus the generated values to `/etc/uk-etro/app.env`:

```dotenv
NODE_ENV=production
PORT=3001
HOST=127.0.0.1
UPLOAD_DIR=/var/lib/uk-etro/uploads
APP_BASE_URL=http://147.45.215.99
```

Add `DATABASE_URL`, `JWT_SECRET` and complete `BOOTSTRAP_ADMIN_*` values only after the operator supplies actual administrator identity values. Set owner/group root and mode 0600.

- [ ] **Step 4: Verify data-plane closure**

Run:

```bash
pg_isready -h 127.0.0.1 -p 5432 -d uk_etro
ss -ltnp | grep 5432
stat -c '%a %U %G %n' /etc/uk-etro/app.env
```

Expected: `600 root root /etc/uk-etro/app.env` and only loopback PostgreSQL.

- [ ] **Step 5: Create pre-release restore point**

Run: `sudo -u postgres pg_dump --format=custom --file=/var/backups/uk-etro/pre-release-empty.dump uk_etro`.

### Task 4: Transfer clean revision, migrate, build and activate preview

**Files:**
- Create on server: a timestamped `/opt/uk-etro/releases/` directory and `/opt/uk-etro/current`
- Modify on server: enabled systemd/Nginx state
- Test: `curl`, `systemctl`, `journalctl`, `ss -ltnp`

**Interfaces:**
- Produces: Node only on `127.0.0.1:3001`; public preview only through Nginx port 80.

- [ ] **Step 1: Archive only a clean validated revision**

Run locally after the application plan succeeds:

```powershell
git status --short
git archive --format=tar --output ..\uk-etro-release.tar HEAD
```

Expected: status is empty. Transfer only this tar over SFTP/SCP; never transfer `.env`, `node_modules`, `.next`, uploads or a database.

- [ ] **Step 2: Extract a named release**

Run remotely:

```bash
release=$(date +%Y%m%d%H%M%S)
install -d -o etro -g etro -m 0755 "/opt/uk-etro/releases/${release}"
tar -xf /root/uk-etro-release.tar -C "/opt/uk-etro/releases/${release}"
chown -R etro:etro "/opt/uk-etro/releases/${release}"
ln -sfn "/opt/uk-etro/releases/${release}" /opt/uk-etro/current
```

- [ ] **Step 3: Install, migrate, bootstrap and build as `etro`**

Run remotely:

```bash
# In a root shell, define the canonical etro_run helper and ETRO_*_ENV name
# lists from docs/DEPLOY.md §3. The helper sources /etc/uk-etro/app.env as root
# and starts a clean etro login session; only this non-secret release path differs.
ETRO_APP_DIR=/opt/uk-etro/current
etro_run '' npm ci
etro_run "$ETRO_DATABASE_ENV" npx prisma generate
etro_run "$ETRO_DATABASE_ENV" npx prisma migrate deploy
etro_run "$ETRO_BOOTSTRAP_ENV" npm run prisma:bootstrap-admin
etro_run "$ETRO_BUILD_ENV" npm run build
```

Expected: no production `seed` command runs.

- [ ] **Step 4: Enable services after syntax checks**

Install `uk-etro.service` and preview Nginx config from the release. Run `nginx -t`, then:

```bash
systemctl daemon-reload
systemctl enable --now uk-etro.service nginx.service
```

- [ ] **Step 5: Smoke preview end-to-end**

Run:

```bash
systemctl --no-pager --full status uk-etro.service
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1/api/feedback
ss -ltnp | grep -E ':(80|443|3001|5432)'
```

Expected: page is 200; API is not a static-export 404; Nginx owns 80; Node/PostgreSQL are loopback only.

### Task 5: Backups, rollback and deferred TLS cutover

**Files:**
- Modify: `docs/DEPLOY.md`, `docs/ACCEPTANCE-CHECKLIST.md`
- Modify on server: backup timer and, after DNS, domain Nginx/Certbot state

**Interfaces:**
- Produces: working daily backup, rollback procedure, DNS-ready domain config.

- [ ] **Step 1: Enable and run backup once**

Install and enable the backup service/timer, then run `systemctl start uk-etro-backup.service` and verify one custom database dump plus one uploads archive under `/var/backups/uk-etro`.

- [ ] **Step 2: Record rollback before each future release**

Record current symlink target and backup filename. A rollback stops service, repoints `/opt/uk-etro/current` to the previous release, restores the matching dump with `pg_restore --clean --if-exists`, starts service, and repeats IP smoke.

- [ ] **Step 3: Wait for DNS evidence**

Check A records for both `uk-etro.ru` and `www.uk-etro.ru`. Do not enable domain Nginx or invoke Certbot until both resolve to `147.45.215.99`.

- [ ] **Step 4: Perform domain cutover when records exist**

Run after DNS:

```bash
nginx -t && systemctl reload nginx
set -a && . /etc/uk-etro/app.env && set +a
certbot --nginx -d uk-etro.ru -d www.uk-etro.ru --redirect --non-interactive --agree-tos -m "$BOOTSTRAP_ADMIN_EMAIL"
```

Then set `APP_BASE_URL=https://uk-etro.ru`, restart service and repeat public HTTPS/login/API/upload/report smoke checks.

- [ ] **Step 5: Commit acceptance evidence**

```powershell
git add deploy docs/DEPLOY.md docs/ACCEPTANCE-CHECKLIST.md
git commit -m "ops: document Timeweb preview deployment"
```

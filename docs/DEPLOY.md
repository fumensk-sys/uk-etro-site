# Deploy Guide — УК ЭТРО (uk-etro-site)

Инструкция по развёртыванию на инфраструктуре заказчика (ТЗ §2: Ubuntu 22.04+,
Node.js 22+, Nginx reverse proxy, PostgreSQL).

Это процедура, а не свидетельство уже выполненного деплоя. До фактического
выполнения команд не отмечайте сервер, DNS/TLS, SMTP или первый аккаунт как
сданные; проверяемые внешние действия перечислены в `ACCEPTANCE-CHECKLIST.md`.

## 1. Подготовка сервера

```bash
# Node.js 22 (NodeSource)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs nginx postgresql

# Пользователь и каталоги неизменяемых релизов
sudo useradd -m -s /bin/bash etro
sudo install -d -o etro -g etro -m 0755 /opt/uk-etro/releases
```

## 2. База данных PostgreSQL

```bash
sudo -u postgres psql -c "CREATE USER etro WITH PASSWORD 'STRONG_PASSWORD';"
sudo -u postgres psql -c "CREATE DATABASE etro OWNER etro;"
```

В `prisma/schema.prisma` смените провайдер:

```prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
```

## 3. Приложение

```bash
# Распакуйте проверенный архив в новый неизменяемый каталог релиза, затем
# переключите только символьную ссылку current на этот релиз.
release=20260821120000
sudo install -d -o etro -g etro -m 0755 "/opt/uk-etro/releases/${release}"
sudo tar -xf /root/uk-etro-release.tar -C "/opt/uk-etro/releases/${release}"
sudo chown -R etro:etro "/opt/uk-etro/releases/${release}"
sudo ln -sfn "/opt/uk-etro/releases/${release}" /opt/uk-etro/current
cd /opt/uk-etro/current
sudo install -d -m 700 /etc/uk-etro
sudo install -m 600 -o root -g root .env.example /etc/uk-etro/app.env
sudoedit /etc/uk-etro/app.env # заполните DATABASE_URL, JWT_SECRET, UPLOAD_DIR, APP_BASE_URL, HOST=127.0.0.1 и PORT=3001
sudo -i

# Канонический helper: используйте его и при первом деплое, и при обновлениях.
# Его первый аргумент — только comma-separated имена переменных, не их значения.
ETRO_APP_DIR=/opt/uk-etro/current
ETRO_DATABASE_ENV='DATABASE_URL'
ETRO_BUILD_ENV='NODE_ENV'
ETRO_BOOTSTRAP_ENV='DATABASE_URL,BOOTSTRAP_ADMIN_EMAIL,BOOTSTRAP_ADMIN_PASSWORD,BOOTSTRAP_ADMIN_FIRST_NAME,BOOTSTRAP_ADMIN_LAST_NAME,BOOTSTRAP_ADMIN_PHONE'
etro_run() (
  environment_names=$1
  shift
  set -a
  . /etc/uk-etro/app.env
  set +a
  if [ -n "$environment_names" ]; then
    exec runuser --login -u etro \
      --whitelist-environment="$environment_names" \
      -- /bin/bash -lc 'cd "$1" && shift && exec "$@"' etro-run "$ETRO_APP_DIR" "$@"
  fi
  exec runuser --login -u etro \
    -- /bin/bash -lc 'cd "$1" && shift && exec "$@"' etro-run "$ETRO_APP_DIR" "$@"
)

# Нулевой whitelist: npm не получает секреты приложения.
etro_run '' npm ci
etro_run "$ETRO_DATABASE_ENV" npm run prisma:generate
etro_run "$ETRO_DATABASE_ENV" npm run prisma:migrate:deploy
# Только для первого запуска: временно добавьте все BOOTSTRAP_ADMIN_* в /etc/uk-etro/app.env.
etro_run "$ETRO_BOOTSTRAP_ENV" npm run prisma:bootstrap-admin
# Сразу удалите все BOOTSTRAP_ADMIN_* из /etc/uk-etro/app.env до активации приложения.
sudoedit /etc/uk-etro/app.env
unset BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD BOOTSTRAP_ADMIN_FIRST_NAME BOOTSTRAP_ADMIN_LAST_NAME BOOTSTRAP_ADMIN_PHONE
# Не запускайте prisma:seed в production: demo seed запрещён и очищает данные.
etro_run "$ETRO_BUILD_ENV" npm run build
exit
```

`/etc/uk-etro/app.env` хранится с владельцем `root:root` и режимом `0600`; не
добавляйте bootstrap-значения в Git, `.env` релиза или историю shell. Одноразовый
bootstrap выполняется после `prisma:migrate:deploy` и до первого запуска сервиса.
После удаления `BOOTSTRAP_ADMIN_*` выполните `sudo systemctl restart uk-etro`,
если сервис уже был активен, чтобы эти значения не оставались в процессе.

Каждый вызов `etro_run` читает защищённый файл только из root-подпроцесса, а
в `etro` передаёт только указанные имена переменных. `runuser --login` заново
устанавливает `HOME=/home/etro`, `USER=etro` и `LOGNAME=etro`; whitelist не
может их переопределить. Поэтому первый `etro_run '' npm ci` штатно создаёт или
использует `/home/etro/.npm`, принадлежащий `etro`. Не запускайте npm от root и
не используйте npm-кэш пользователя root.

SMTP остаётся необязательным для запуска. Без `SMTP_HOST` и `SMTP_FROM` приложение
не отправляет письмо и возвращает результат `not-configured`; это не является
доставкой. СБИС/ЭДО в этой поставке отключён и не должен получать credentials
или вебхуки до отдельного этапа интеграции.

Проверка: `HOST=127.0.0.1 PORT=3001 npm run start` → http://127.0.0.1:3001

## 4. Systemd-сервис

`/etc/systemd/system/uk-etro.service`:

```ini
[Unit]
Description=UK ETRO Next.js
After=network.target postgresql.service

[Service]
User=etro
WorkingDirectory=/opt/uk-etro/current
ExecStart=/usr/bin/npm run start
Restart=always
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=3001
EnvironmentFile=/etc/uk-etro/app.env

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now uk-etro
```

## 5. Nginx reverse proxy

`/etc/nginx/sites-available/uk-etro`:

```nginx
server {
    listen 80;
    server_name uk-etro.ru www.uk-etro.ru;
    client_max_body_size 32m;   # загрузка фото и PDF

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/uk-etro /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
# HTTPS: certbot --nginx -d uk-etro.ru -d www.uk-etro.ru
```

## 6. Файловое хранилище

Загружаемые файлы (фото помещений, вложения заявок, PDF-документы) лежат в
`/var/lib/uk-etro/uploads/` при значении `UPLOAD_DIR` из `.env.example` и
отдаются через `/uploads/*` (rewrite на API-роут). До запуска создайте каталог
и выдайте его владельцу приложения:

```bash
sudo install -d -o etro -g etro -m 750 /var/lib/uk-etro/uploads
```

Каталог должен переживать деплой — включите его в бэкап вместе с дампом БД.

## 7. Обновление версии

```bash
# Сначала подготовьте и проверьте новую версию отдельно от работающего релиза:
# /opt/uk-etro/releases/<new-release>
# После этого переключите current. Не выполняйте git pull в current.
sudo -i
# В новом root shell вставьте канонический etro_run и ETRO_*_ENV из раздела 3.
ln -sfn /opt/uk-etro/releases/<new-release> /opt/uk-etro/current
etro_run '' npm ci
etro_run "$ETRO_DATABASE_ENV" npm run prisma:generate
etro_run "$ETRO_DATABASE_ENV" npm run prisma:migrate:deploy
etro_run "$ETRO_BUILD_ENV" npm run build
systemctl restart uk-etro
exit
```

## 8. Бэкапы

```bash
pg_dump -U etro etro | gzip > /backup/etro-$(date +%F).sql.gz
tar -czf /backup/uploads-$(date +%F).tar.gz /var/lib/uk-etro/uploads
```

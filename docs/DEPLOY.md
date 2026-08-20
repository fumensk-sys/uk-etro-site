# Deploy Guide — УК ЭТРО (uk-etro-site)

Инструкция по развёртыванию на инфраструктуре заказчика (ТЗ §2: Ubuntu 22.04+,
Node.js 22+, Nginx reverse proxy, PostgreSQL).

## 1. Подготовка сервера

```bash
# Node.js 22 (NodeSource)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs nginx postgresql

# Пользователь и каталог приложения
sudo useradd -m -s /bin/bash etro
sudo mkdir -p /opt/uk-etro && sudo chown etro:etro /opt/uk-etro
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
cd /opt/uk-etro
# распакуйте архив исходников или git clone
cp .env.example .env          # заполните DATABASE_URL, JWT_SECRET, SMTP_*
npm ci
npm run prisma:generate
npm run prisma:migrate:deploy # применит зафиксированные миграции PostgreSQL
# Не запускайте prisma:seed в production: demo seed запрещён и очищает данные.
npm run build
```

Проверка: `npm run start` → http://localhost:3000

## 4. Systemd-сервис

`/etc/systemd/system/uk-etro.service`:

```ini
[Unit]
Description=UK ETRO Next.js
After=network.target postgresql.service

[Service]
User=etro
WorkingDirectory=/opt/uk-etro
ExecStart=/usr/bin/npm run start
Restart=always
Environment=NODE_ENV=production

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
        proxy_pass http://127.0.0.1:3000;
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
`/opt/uk-etro/uploads/` и отдаются через `/uploads/*` (rewrite на API-роут).
Каталог должен переживать деплой — включите его в бэкап вместе с дампом БД.

## 7. Обновление версии

```bash
cd /opt/uk-etro
git pull               # или распаковка нового архива
npm ci
npm run prisma:migrate:deploy # применит зафиксированные миграции PostgreSQL
npm run build
sudo systemctl restart uk-etro
```

## 8. Бэкапы

```bash
pg_dump -U etro etro | gzip > /backup/etro-$(date +%F).sql.gz
tar -czf /backup/uploads-$(date +%F).tar.gz /opt/uk-etro/uploads
```

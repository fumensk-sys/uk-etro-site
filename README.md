# УК ETRO — сайт управляющей компании

Платформа аренды и управления коммерческой недвижимостью: публичный каталог помещений
и личные кабинеты арендатора, арендодателя и администратора (CRM заявок, договоры, ЭДО).

## Стек

- **Next.js 16** (App Router) + React 19, TypeScript
- **Tailwind CSS 4** + shadcn/ui (Radix)
- **Prisma 6** + PostgreSQL (зафиксированные миграции)
- Типографика: **Prata** (display, кириллица) + **Onest** (текст), `next/font`

## Запуск

```bash
npm install

# укажите PostgreSQL DATABASE_URL в закрытом .env или EnvironmentFile
npm run prisma:generate
npm run prisma:migrate:deploy
# npm run prisma:seed  # только для отдельной non-production базы с демо-данными

npm run dev        # http://localhost:3000
```

Переменные окружения — в `.env`:

```
DATABASE_URL="postgresql://etro_app:<password>@127.0.0.1:5432/uk_etro?schema=public"
```

## Демо-доступы (создаются сидом)

| Роль         | Email                | Пароль |
| ------------ | -------------------- | ------ |
| Администратор| admin@etro.local     | admin  |
| Арендатор    | tenant@etro.local    | tenant |
| Арендодатель | landlord@etro.local  | owner  |

Блок с демо-доступами на странице входа показывается **только в dev-сборке**.

## Полезные скрипты

```bash
npm run build              # прод-сборка (next build --webpack)
npm run start              # прод-сервер
npm run lint               # eslint
node scripts/optimize-images.mjs   # PNG → WebP для public/properties (нужен sharp)
```

## Структура

- `app/` — публичные страницы (`/`, `/properties`, `/about`, `/contacts`, `/privacy`),
  кабинеты (`/dashboard`, `/landlord`, `/admin`) и API-роуты
- `components/marketing/` — компоненты витрины (шапка, футер, карточка, галерея, фильтры)
- `components/dashboard/` — компоненты кабинетов (сайдбар, канбан, стат-карточки)
- `lib/site-config.ts` — единые контакты/реквизиты компании (меняются в одном месте)
- `lib/labels.ts` — словарь подписей для enum-статусов/категорий
- `prisma/` — схема и сид демо-данных

## Примечания

- Форма обратной связи (`/contacts`) и запрос восстановления пароля пишут обращения
  в `data/feedback.jsonl` через `POST /api/feedback` — точка для подключения CRM/SMTP.
- `/overview-export` — служебная страница для скриншотов, в production отдаёт 404.
- Тёмная тема не поддерживается осознанно: палитра светлая, токены — в `app/globals.css`.

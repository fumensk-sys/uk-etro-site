# УК ETRO — сайт управляющей компании

Платформа аренды и управления коммерческой недвижимостью: публичный каталог помещений
и личные кабинеты арендатора, арендодателя и администратора (заявки, договоры и документы).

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

## Production: что требуется отдельно

- Первый администратор создаётся однократной командой `npm run prisma:bootstrap-admin`
  после миграции; значения `BOOTSTRAP_ADMIN_*` не хранятся в репозитории.
- `npm run prisma:seed` создаёт демонстрационные данные и запрещён в production.
- Файлы живут в `UPLOAD_DIR` вне каталога релиза; пример переменных приведён в
  [`.env.example`](.env.example), порядок — в [руководстве по развёртыванию](docs/DEPLOY.md).
- Наличие исходного кода не подтверждает выполненный серверный деплой, DNS/TLS,
  SMTP-доставку или клиентское принятие материалов. Внешние проверки перечислены
  в [чек-листе приёмки](docs/ACCEPTANCE-CHECKLIST.md).

## Внешние интеграции

- Почтовый модуль возвращает наблюдаемый результат: отсутствие SMTP —
  `not-configured`, ошибка транспорта — `failed`. Успешное выполнение SMTP не
  является подтверждением прочтения сообщения получателем.
- СБИС/ЭДО в текущей поставке намеренно отключён: не создаются токены, ID
  документов и успешные статусы; соответствующие API возвращают `503`. Реальная
  интеграция требует отдельного этапа, учётных данных и проверок.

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

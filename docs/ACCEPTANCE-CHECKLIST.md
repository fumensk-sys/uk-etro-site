# Матрица приёмки УК «ЭТРО»

**Дата составления:** 21 августа 2026 г.
**Дата сверки Stage 1:** 25 августа 2026 г.
**Назначение:** матрица доказательств для приёмки исходного кода Stage 1.
Это не двусторонний акт и не заявление о развёртывании или полной сдаче.

Дополнительно к меткам ниже: `VERIFIED` — команда/файл/хеш; `NOT_RUN` —
ещё не выполнялось; `BLOCKED_EXTERNAL` — внешнее действие владельца/Заказчика.

Поставки ТЗ §7 являются безусловными: `docs/ADMIN-GUIDE.pdf`, исходный ZIP
с проверенной историей, восстановленный дамп тестовых данных, `.env.example`
и Deploy Guide. PDF, `.env.example` и Deploy Guide уже в дереве. ZIP/история
и дамп фиксируются в `docs/PRODUCTION-RELEASE-EVIDENCE.md` (`NOT_RUN` до
упаковки / до серверной приёмочной БД).

Отсутствующий письменный протокол границы этапа и ограниченной роли
EMPLOYEE без Helpdesk — `BLOCKED_EXTERNAL` только для финального Акта.
Он не блокирует авторизованную промежуточную техническую публикацию.

## Как читать статусы

- **[x] Исходный код** — требование имеет указанное доказательство в текущей
  ветке и может быть проверено статически; это не заменяет проверку в браузере,
  с реальной PostgreSQL или на сервере.
- **[ ] Live / заказчик** — для закрытия нужны фактический сервер, данные,
  доступы, права на контент или подтверждение заказчика.
- **[!] Gap** — требование ТЗ пока не выполнено в исходном коде. Его нельзя
  выдавать за внешний блокер или завершённую работу.

## Зафиксированная исходная точка

- Проверенный до изменения этой документации baseline:
  `38ba4533101df7ce53bfdf4b09f3fdc3715ba39b`
  (`fix: keep document drafts neutral`).
- На момент фиксации baseline `git status --short` не вывел строк: рабочее
  дерево было чистым.
- Этот документ намеренно не содержит собственный итоговый hash: коммит,
  который его добавит, ещё не существует. Точный HEAD и SHA-256 созданного
  исходного архива фиксируются после коммита в отчёте Task 7. Это
  **промежуточное evidence-доказательство до отдельной задачи
  password-reset**, а не финальная сдача.
- В рамках этой проверки не запускались локальные PostgreSQL, Docker,
  HTTP-сервер, SMTP, СБИС или локальные порты.

## Матрица требований договора и ТЗ

| Раздел ТЗ / результат | Доказательство в исходниках | Статус и обязательное действие для приёмки |
| --- | --- | --- |
| Публичный сайт: главная, каталог, карточка, контакты, privacy | `app/page.tsx`, `app/properties/page.tsx`, `app/properties/[id]/page.tsx`, `app/contacts/`, `app/privacy/page.tsx`; production build | **[x] Исходный код.** **[ ] Live:** визуальная проверка всех страниц с фактической БД, адресами и контентом. |
| Формы обратной связи и согласие на ПД | `components/marketing/lead-form.tsx`, `components/marketing/property-request-dialog.tsx`, `app/contacts/contacts-client.tsx`, `/privacy` | **[x] Исходный код:** обязательные client-side чекбоксы и ссылки на privacy. **[ ] Заказчик:** юридическая и редакционная проверка текстов, фактическая отправка и обработка заявки. |
| Каталог: фильтры по площади/цене/этажу и пагинация | `app/properties/properties-client.tsx`, `components/marketing/filter-panel.tsx`, `lib/catalog.ts` | **[x] Исходный код.** **[ ] Live:** наполнить PostgreSQL и проверить фильтрацию/пагинацию в браузере. |
| Карточка объекта: минимум 5 фотографий | `components/dashboard/premise-photos-dialog.tsx`; пять candidate-файлов `public/properties/real/*.webp` описаны в `CONTENT-INVENTORY.md` | **[ ] Заказчик / live:** наличие файлов не доказывает пять согласованных фото на каждой фактической карточке, права использования или связь с production-БД. |
| Контакты и встроенная карта | `app/contacts/`, `lib/site-config.ts` | **[x] Исходный код.** **[ ] Заказчик / live:** подтвердить реквизиты, адрес, контакты и работу выбранного картографического провайдера. |
| Авторизация, роли TENANT/ADMIN и сотрудник Helpdesk | `lib/auth.ts`, `lib/auth-server.ts`, `middleware.ts`, административные и tenant-маршруты; `tests/auth-production.test.ts`, `tests/requests-idor.test.ts` | **[x] Исходный код:** production JWT fail-closed и проверка прав на создание заявки. **[ ] Live:** создать первого администратора и выполнить ролевой smoke-test. LANDLORD остаётся заделом для будущего расширения. |
| Восстановление пароля через e-mail (ТЗ 4.1) | `lib/auth/password-reset-service.ts`, `app/api/auth/password-reset/*`, `app/reset-password/` | **[x] Исходный код:** одноразовый токен, без SMTP — `503 SMTP_NOT_CONFIGURED`. **[ ] Live / BLOCKED_EXTERNAL:** реальная доставка письма после настройки SMTP. |
| Кабинет арендатора: заявки, документы PDF, список/сортировка | `app/dashboard/requests/`, `app/dashboard/contracts/page.tsx`, `app/api/documents/`, `app/api/uploads/[filename]/route.ts` | **[x] Исходный код.** **[ ] Live:** проверить реальные договоры, PDF, права доступа и загрузки на развёрнутом сервере. |
| Создание заявки, категории, комментарии, до 5 JPG/PNG | `app/dashboard/requests/new/page.tsx`, `app/api/requests/[id]/attachments/route.ts`, `app/api/requests/[id]/comments/route.ts` | **[x] Исходный код:** серверно ограничивает число вложений `MAX_ATTACHMENTS = 5`, типы JPG/PNG и размер. **[ ] Live:** проверить фактическую загрузку в persistent storage. |
| Helpdesk: статусы, канбан, назначение, SLA и просрочка | `components/dashboard/kanban-board.tsx`, `app/admin/requests/page.tsx`, `app/api/requests/[id]/status/route.ts`, `app/api/requests/[id]/route.ts` | **[x] Исходный код:** NEW → IN_PROGRESS → DONE / REJECTED, назначение и SLA. **[ ] Live:** провести сценарий на production-данных. |
| Редактор шаблонов заявок | `app/admin/templates/page.tsx`, `app/api/request-templates/`, `lib/request-templates.ts` | **[x] Исходный код.** **[ ] Live:** создать, изменить и применить шаблон под учётной записью администратора. |
| Rating после первого выполнения | `lib/request-rating.ts`, `app/api/requests/[id]/rating/route.ts`, `app/rate-request/page.tsx`, `tests/request-rating.test.ts` | **[x] Исходный код:** 30-дневный хешированный одноразовый token, atomic first-completion и серверная защита повторного использования. **[ ] Live:** ссылка требует `APP_BASE_URL` и реальной SMTP-доставки; подтвердить получение и сохранение оценки. |
| Административные отчёты, фильтры, таблица, XLSX и графики | `lib/admin-reporting.ts`, `app/api/admin/reports/route.ts`, `app/admin/reports/reports-client.tsx`, `tests/admin-reporting.test.ts`, `tests/report-export.test.ts` | **[x] Исходный код:** ADMIN-only API, точный ограниченный набор строк, SheetJS XLSX, Recharts и Novosibirsk business-date semantics. **[ ] Live:** сравнить метрики, XLSX и графики с фактической БД. |
| 1С и СБИС/ЭДО как задел, без ложного успеха | `docs/INTEGRATIONS.md`, `lib/edo-service.ts`, `app/api/webhooks/sbis/route.ts`, `tests/edo-disabled.test.ts` | **[x] Исходный код:** прямая интеграция не заявлена как работающая; отключённый СБИС отвечает честной ошибкой. **[ ] Отдельный этап:** договор, credentials, КЭП, API и end-to-end приёмка. |
| Почтовые уведомления | `lib/mailer.ts`, `tests/mailer-status.test.ts`, `.env.example` | **[x] Исходный код:** отсутствие SMTP — `not-configured`, ошибка транспорта — `failed`, без фиктивной доставки. **[ ] Заказчик / live:** передать SMTP-реквизиты и подтвердить получение тестовых писем. |
| PostgreSQL и фиксированная миграция | `prisma/schema.prisma`, `prisma/migrations/20260820000100_initial_postgresql/`, `package.json` (`prisma:migrate:deploy`) | **[x] Исходный код:** PostgreSQL provider, зафиксированная миграция и bootstrap-команда. **[ ] Server:** реальное `prisma migrate deploy`, создание администратора и проверка данных. |
| Nginx, loopback Node, persistent uploads | `docs/DEPLOY.md`, `scripts/run-next.mjs`, `lib/file-storage.ts`, `.env.example` | **[x] Инструкция и код:** Node рассчитан на `127.0.0.1:3001`, `UPLOAD_DIR` вынесен из релиза. **[ ] Server:** создать пользователя/каталоги, unit, Nginx и проверить доступность/права. |
| Резервные копии PostgreSQL и файлов | `docs/DEPLOY.md` §8 | **[ ] Live:** нет созданного дампа, бэкапа uploads или доказанной процедуры восстановления. |
| IP-preview на Timeweb | План развёртывания и `docs/DEPLOY.md` | **[ ] Live:** серверная миграция/запуск/HTTP smoke-test ещё не являются доказанными этой матрицей. |
| Домен, DNS и TLS | `docs/DEPLOY.md` содержит последующие команды Nginx/Certbot | **[ ] Внешний блокер:** DNS домена и успешное HTTPS-подключение должны быть проверены после публикации зоны; до этого не отмечать как выполненное. |
| Согласование контента и прав на изображения | `docs/CONTENT-INVENTORY.md` | **[ ] Заказчик:** подтвердить для каждого опубликованного объекта фото, лицензию/право, порядок, текст, адрес, цену, контакты и юридические тексты. |
| `.env.example`, Deploy Guide и руководство администратора | `.env.example`, `docs/DEPLOY.md`, `docs/ADMIN-GUIDE.md`, `docs/ADMIN-GUIDE.pdf` | **[x] Исходный код / ТЗ §7:** пример окружения, Deploy Guide и PDF руководства присутствуют в дереве без секретов. PDF — договорной артефакт передачи; авторитетный русский текст остаётся в Markdown. |
| Исходный архив и история коммитов | Task 9: exact-commit source ZIP + Git history bundle вне Git | **ТЗ §7 безусловно.** До упаковки: `NOT_RUN`. Путь и SHA-256 фиксируются в `docs/PRODUCTION-RELEASE-EVIDENCE.md` после чистого HEAD. |
| Дамп БД с тестовыми данными | `docs/DB-DUMP-TEST-DATA.md` | **ТЗ §7 безусловно.** Статус дампа: `NOT_RUN`. Процедура не запускает seed и не трогает локальную БД. Дамп возможен только после инвентаризации сервера и отдельной приёмочной БД в Task 10. |
| Quality gates исходников | `npm ci`, `npm run prisma:generate`, `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `git diff --check` | **[x] Статическая проверка 21.08.2026:** после чистой установки был явно сгенерирован Prisma Client, затем `npm test` — 30/30, typecheck, lint, build и diff-check завершились с code 0. Первый `npm test` сразу после `npm ci` закономерно показал отсутствие сгенерированного Prisma Client; это setup-предусловие зафиксировано в отчёте Task 7, а не выдано за успешный первый прогон. Успех gates не закрывает пункты с live/заказчиком. |

## Известные нефатальные технические долги

- Неразрешённые результаты `npm audit` должны быть отдельно триажированы; их
  исправление не запускалось автоматически, чтобы не внести несогласованные
  dependency-upgrades.
- В `lib/labels.ts` и `app/admin/contracts/page.tsx` остаются недостижимые
  legacy-метки `pending`. Текущая schema/API не выдаёт такой статус, а legacy
  документ `PENDING` сериализуется нейтрально как draft и не меняет ACTIVE
  договор. Это отложенная чистка label-кода, а не работающий workflow ЭДО.

## Внешние действия перед подписанием акта

1. Получить от заказчика данные первого администратора и задать их только во
   временных `BOOTSTRAP_ADMIN_*` в `/etc/uk-etro/app.env`; удалить сразу после
   bootstrap.
2. Выполнить на сервере миграцию, запуск сервиса, IP-preview, ролевой smoke-test,
   проверку persistent uploads, бэкап и тест восстановления.
3. После делегирования домена проверить DNS, затем HTTPS/TLS; без этого не
   подтверждать публикацию `uk-etro.ru`.
4. Получить SMTP-реквизиты и подтверждение тестовой доставки.
5. Получить письменный протокол границы этапа и ограниченной роли EMPLOYEE
   без Helpdesk. Это `BLOCKED_EXTERNAL` для финального Акта и не блокирует
   авторизованную промежуточную техническую публикацию.
6. Получить письменное подтверждение заказчика по всем публикуемым материалам и
   пройти совместную приёмку в браузере.

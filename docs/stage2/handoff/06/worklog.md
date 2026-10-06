# Чат 6 «Коннектор Exchange и миграция 1С» — журнал работы и точка остановки

Источник: транскрипт `session_012mqA338qqGD7yQA5vW72DU` (6 октября 2026, 13:04:40Z–14:23:24Z), прочитан целиком: 351 событие user/assistant за 9 страниц, плюс системные события последней страницы (лимит запросов, прерывания). Тред `cmsg_01XmeBKsSqD8cz652TRjuzXE3W4XCirkrc3bNxoxWXRCkE`, координатор `session_0135bo47W5JeGEHXeAdChFWe`.

Связанные файлы восстановления:
- `prompts/06-integrations.md`: начальный промпт дословно.
- `inbox/06.md` / `outbox/06.md`: входящие и исходящие сообщения дословно.
- `worklog/06-compaction-summary.md`: сводка автокомпакции на 13:31:55Z дословно (самоописание состояния, плана и ограничений).
- `worklog/06-unpushed/docs/CONNECTOR.md`: единственный файл репозитория, который успели написать.
- `worklog/06-artifact/questionnaire-7b78b2d8.md` + `scheme-widget.jsx`: содержимое Claude Doc со схемой и опросным листом, собранное из операций.
- `shared/stage2/integrations/src/build_registry_form.py`, `shared/stage2/status/06-integrations.md`, `shared/stage2/integrations/Реестр-выгрузок-v1.regenerated.xlsx`.

## 0. Среда сессии (важно для продолжения)

- Клон репозитория в контейнере сессии: `/home/claude/uk-etro-site`, ветка `claude/stage2-integrations-exchange-1c-g3z5bm`. Она указывает на `81139d0` (= `origin/main`; проверено `git ls-remote`/`git merge-base`, rebase не нужен: 81139d0 это fast-forward от 1f2d730).
- **Коммитов нет, push нет, PR нет.** `git ls-remote origin` на 06.10 ~14:35Z: на GitHub нет ветки `claude/stage2-integrations-exchange-1c-g3z5bm` (есть только `main`, `claude/project-thread-2qqspl`, `claude/stage2-platform-foundation-4wpuda` = PR #1). Ветка существовала лишь как локальная remote-tracking ссылка в контейнере сессии; её создаст первый `git push -u origin <branch>`.
- В клоне выполнен `npm ci` (node_modules; Node v22.22.0, npm 10.9.4). Это не изменение файлов в git.
- Окружение: python3 + openpyxl 3.1.5, pandoc, LibreOffice (soffice), openssl 3.0.13, pdftoppm/pdftotext, markitdown. `clamdscan`/`clamscan` отсутствуют. `node:sqlite` работает (ExperimentalWarning). `crypto.createHash('md4')` падает (OpenSSL 3), так что для NTLM нужен MD4 на чистом JS.
- npm на 06.10: fast-xml-parser 5.11.2, postal-mime 4.0.4, sanitize-html 2.18.0, zod@3 → 3.25.76 (в корне репо `zod ^3.24.1`, установлен 3.25.76).

## 1. Хронология

| Время (UTC) | Что сделано |
|---|---|
| 13:04:40 | Старт: релей координатора (бриф чата 6, цитаты пользователя How). |
| 13:05–13:09 | Прочитаны TEAM.md, roles/06-integrations.md, status/README.md, inputs-from-customer.md, contract.md (ТЗ 2.5–2.7, 3.6–3.8, 4, 5.1), HANDOVER.md, package.json, tsconfig, .env.example, prisma/schema.prisma, proxy.ts, lib/capabilities.ts, lib/route-guards.ts, lib/security/request-security.ts, lib/auth-server.ts, lib/stage1-surface.ts, lib/file-storage.ts, тесты поверхности, nginx-шаблон, systemd-юнит, docs/DEPLOY.md, docs/INTEGRATIONS.md. `npm ci`. Найдено, что Next 16 обрезает тело запроса в proxy на 10 МБ (`experimental.proxyClientMaxBodySize`, `body-streams.js cloneBodyStream`). |
| 13:09 | Прочитан план Этапа 2 (Claude Doc b3f7cecb…) по слову «коннектор». |
| 13:10–13:14 | Релей: проверить базу; `main` = 81139d0, ветка уже на нём. |
| 13:16 | Релей: контракт платформы `interfaces/01-platform.md`. Прочитан. Веб-проверки: блокировка EWS в Exchange Online с 01.10.2026 (on-prem не затронут), Extended Protection по умолчанию с Exchange 2019 CU14, БД ClamAV недоступна из РФ с 2022 (нужно зеркало). |
| 13:17–13:26 | Создан Claude Doc «Коннектор Exchange: схема подключения и опросный лист для ИТ-службы» (https://claude.ai/code/artifact/7b78b2d8-6507-401a-b66c-e13cf26d3266), заполнены 9 разделов, SVG-схема-виджет, скриншот проверен. Ревизия 10. |
| 13:20:43 | Релей: TEAM.md v2.1, блок «Обновление 06.10 (вечер)» в брифе, decisions.md. |
| 13:21:13 | send_message координатору для чата 1: лимит тела в proxy.ts, вариант A (исключить `/api/ingest/` из matcher). |
| 13:27–13:36 | Форма реестра выгрузок 1С: генератор `build_registry_form.py` (Write 13:30), три патча (13:33:04, 13:33:29, 13:35:32), пересчёт LibreOffice: 1180 формул, 0 ошибок, PDF 14 стр., визуальная проверка. Копия в `/mnt/project-files/stage2/integrations/Реестр-выгрузок-v1.xlsx` (74 257 байт). |
| 13:31:55 | Автокомпакция контекста (сводка: `worklog/06-compaction-summary.md`). |
| 13:36:40 | Записан `/mnt/project-files/stage2/status/06-integrations.md`. |
| 13:37:15 | Ответ в треде (результаты к 08.10, «Нужно от Заказчика», «Нужно от чата 1»), приложены ссылка на документ и xlsx. |
| 13:38:25 | Релей: чат 1 принял вариант A (withMachine, контракт v1.1 §8). |
| 13:38:37 | Карточка решения: «Открыть PR коннектора из второй ветки, отдельно от PR платформы?» (рекомендован вариант «Вторая ветка»). |
| 13:38–13:40 | Прочитан контракт платформы v1.1 (§8 withMachine), ветка чата 1 (PR #1). Созданы задачи #1 docs, #2 ingest API, #3 коннектор. |
| 13:40:05 | Релей: `services/` исключён из корневых tsconfig/ESLint в PR #1, добавлен workflow `connector.yml`. |
| 13:43:06 | Задача #1 → in_progress; статус «✱ Пишу docs/CONNECTOR.md с контрактом ingest API v1». |
| 13:45:17 | **Write `docs/CONNECTOR.md`** (272 строки) в клоне сессии. |
| 13:45:17 → | Лимит запросов: `rate_limit` 429, five_hour, `status: rejected`, overage `out_of_credits`, `resetsAt` = 2026-10-06 17:20:00 UTC; повторы каждые 30 с. |
| 13:54:48, 13:57:01 | Пользователь прерывает (запрос висел на лимите). 13:54:55: к треду привязано устройство пользователя (служебное). |
| 14:20:43 | Пользователь выбрал в карточке **«Вторая ветка»** (option A). Сессия снова упёрлась в лимит, ответа не дала. |
| 14:23:24 | Прерывание пользователем. Конец транскрипта. |

## 2. Файлы репозитория (не закоммичены, не запушены)

| Путь | Статус | Что это |
|---|---|---|
| `docs/CONNECTOR.md` | **создан, полный** (Write 13:45:17, правок после нет; совпадает с эхо результата). Копия: `worklog/06-unpushed/docs/CONNECTOR.md` | Архитектура коннектора и приёма писем; §1 границы (ТЗ 2.5, 3.6.1–3.6.4, 3.6.9); §2 схема (mermaid); §3 путь письма (8 шагов); §4 безопасность; **§5 контракт ingest API v1**; §6 модели хранения; §7 служба на VM; §8 env платформы. Ссылается на ещё не существующие `docs/ingest-api/*.json` (примеры для тестов обеих сторон) и `services/exchange-connector/README.md`. |

Запланированы, но **не созданы** (ничего из этого нет даже локально):
- Задача #1 (in_progress): `docs/MIGRATION.md` (этапы, идемпотентность, сопоставление между двумя базами, конфликты, отчёт), `docs/MIGRATION-REGISTRY.md` (формат реестра, «строка заголовков 4» как контракт для загрузчика), `docs/templates/migration-registry-v1.xlsx` (шаблон реестра), `docs/ingest-api/*.json`.
- Задача #2: блок Prisma `// ===== 3.6/3.8 Интеграции (владелец: чат 6) =====` с моделями `MailSource`, `MailMessage`, `MailParticipant`, `MailMessageOrigin`, `MailAttachment`, `MailBlob`, `ConnectorHeartbeat`, `ConnectorError` + миграция (`npx prisma migrate dev --name <module>_<slug>`, существующие не трогать); `lib/mail/ingest/*` (zod-схемы, обработчики с DI по образцу `lib/leads-route.ts` → `lib/*-production.ts` → `app/api/.../route.ts`, временная заглушка `withMachine` в своей зоне под сигнатуру контракта §8); `app/api/ingest/v1/*`; `lib/surface/modules/mail.ts` (`access: "machine"`); тесты node:test; `.env.example` (`UKETRO_FEATURE_INGEST`, `INGEST_TOKEN_SHA256`, `INGEST_MAX_BODY_MB`, без значений-секретов). В теле PR: «Зависит от #1 и PR-2».
- Задача #3: `services/exchange-connector/**` (см. §4).

## 3. Файлы в общей папке `/mnt/project-files/`

| Путь | Восстановлено | Примечание |
|---|---|---|
| `stage2/integrations/src/build_registry_form.py` | `shared/stage2/integrations/src/build_registry_form.py`, полная финальная версия | Исходный Write (513 строк; дословно совпадает с Read 13:31:58) плюс три патча python-скриптами, применены по порядку тем же кодом (патч 1 без assert, проверка: строка `continue` на 180-й, как в сессии). 37 221 байт. Запуск: `python3 build_registry_form.py <out.xlsx>`. |
| `stage2/integrations/Реестр-выгрузок-v1.xlsx` | бинарный; пересобран как `shared/stage2/integrations/Реестр-выгрузок-v1.regenerated.xlsx` | Оригинал (74 257 байт) = вывод генератора, пересчитанный LibreOffice (`recalc.py` из скилла xlsx, 1180 формул, 0 ошибок). Пересобранная копия (69 663 байт) получена тем же генератором **без** пересчёта, поэтому в ней нет закэшированных значений формул; Excel/LibreOffice посчитают их при открытии. Для точного повтора: генератор, затем `recalc.py <file> 90`. |
| `stage2/status/06-integrations.md` | `shared/stage2/status/06-integrations.md`, полный | Write 13:36:40, правок нет. «Обновлено: 2026-10-06 20:40 (Новосибирск)». |
| `stage2/integrations/`, `stage2/integrations/src/` | — | Каталоги созданы сессией. |

Структура формы реестра (ТЗ 3.8.2): листы «Инструкция», «Источники» (заведены S1 1С: Электроагрегат, S2 1С: УК, S3 Таблицы помещений, S4 Фотобанк помещений, S5 Связанные документы (файлы), S6 Архив переписки Exchange; COUNTIF/SUMIF по пакетам), «Пакеты» (22 колонки A–V; колонки Исполнителя: SHA-256, статус приёма, «Прочитано записей», «Расхождение: прочитано − заявлено» с красной подсветкой), «Поля пакетов», «Состав полей» (справка: какие поля нужны платформе), «Справочники» (именованные списки + динамические `СписокИсточниковРеестра`/`СписокПакетовРеестра` через OFFSET). Заголовки в строке 4, пример в строке 5, данные 6–300. Без жёлтой заливки (ТЗ 2.1). Сроки в инструкции: реестр до 10.10.2026, выгрузки для пробной загрузки до 30.10.2026, чтобы отчёт был готов к 06.11.2026.

## 4. Артефакт: схема подключения и опросный лист

https://claude.ai/code/artifact/7b78b2d8-6507-401a-b66c-e13cf26d3266: Claude Doc (не HTML-файл), ревизия 10, вкладка `1194df17-5869`, узел текста `5dcd4d41-e2e8`, виджет-схема `176d1a20-c75c`. Разделы: вводный абзац (ответы до 10.10, ящик/учётка/VM до 16.10); Схема подключения (SVG); Как работает обмен (8 шагов); Что подготовить ИТ-службе (7 задач с датами); Опросный лист (**44 вопроса, 8 разделов**: A Exchange и EWS A1–A12, B служебный ящик и копии потоков B1–B9, C служебная учётная запись C1–C3, D каталог обмена D1–D4, E VM E1–E6, F сеть F1–F4, G объёмы G1–G2, H хранение и доступ (для руководства) H1–H4; колонка «Ответ» пустая); Требования к VM; Сетевые доступы; Варианты подключения (**A**: EWS к служебному ящику, основной; **B**: IMAP4 к служебному ящику; **C**: журналирование / Foreign connector в каталог .eml); Команды для ИТ-службы (1–7 только чтение; пример настройки варианта A на адресах example.ru); Источники. Полный текст: `worklog/06-artifact/questionnaire-7b78b2d8.md`.

## 5. План черновых PR к 10.10

Изначально (бриф и статус) три PR:
1. **«Документация интеграций»**: `docs/CONNECTOR.md` (+ контракт API), `docs/MIGRATION.md`, `docs/MIGRATION-REGISTRY.md`, шаблон реестра. В статусе срок черновика 08.10. Позже (по чеклисту 13:43) сессия сводила документацию в PR платформы: «пока ответа нет, делаю PR платформы с документацией и контрактом API в своей ветке».
2. **«Ingest API v1» (платформа)**: модели + миграция, `lib/mail/ingest/*`, `app/api/ingest/v1/*`, `lib/surface/modules/mail.ts`, тесты (через `createProxy`/DI), `.env.example`. Черновик к 10.10, «Зависит от #1 и PR-2» (PR-2 чата 1 «Роли, подразделения, поверхность и флаги», готов к 09.10).
3. **«Каркас коннектора»** `services/exchange-connector` (TypeScript, Node 22, свои `package.json`, `package-lock.json`, `tsconfig.json`, скрипты `typecheck`, `lint`, `test` под workflow `connector.yml`): конфиг (zod), мок-сервер EWS с инъекцией сбоев, клиент EWS (прямой SOAP: `SyncFolderItems` с сохранением SyncState только после записи в очередь; `GetItem` с `IncludeMimeContent`; `ErrorServerBusy`/BackOffMilliseconds; `ErrorInvalidSyncStateData` → ресинхронизация), разбор MIME (кириллические кодировки, разворачивание journal report), локальная очередь SQLite (WAL, synchronous FULL; состояния NEW→PARSED→SENT→ATTACHMENTS_DONE→ACKED / FAILED / QUARANTINED / UNCERTAIN; при UNCERTAIN сначала `lookup`), повторы с backoff+jitter, подключаемая аутентификация (сейчас Basic, позже NTLMv2 + CBT), подключаемый антивирус (clamdscan / команда для Kaspersky/Dr.Web / none только в тестах; непроверенное не считается чистым), локальный карантин, клиент платформы на node:https (CA-файл, опционально SPKI-pin, без редиректов, строгая zod-проверка ответов, URL только из конфига), токен через systemd `LoadCredential`, heartbeat раз в 60 с, CLI (`run`, `status`, `errors`, `retry`, `check-config`, `test-ews`, `test-platform`, `mock-ews`), наблюдатель каталога обмена, systemd-юнит с hardening в `deploy/`, README по п. 2.7, тесты на node:test и фикстуры в `test/fixtures` (JSON-примеры ingest проверяют обе стороны). До решения по ветке коннектор собирается локально.

**Решение пользователя 14:20:43Z: «Вторая ветка»**: PR коннектора открыть из второй ветки, отдельно от PR платформы. Сессия на это не отреагировала (лимит). Порядок по TEAM.md §4: перед пушем `git fetch origin main && git merge origin/main`; проверки `npm run typecheck && npm run lint && npm test && npm run build`; Conventional Commits по-русски без упоминания моделей; тело PR «Было/Стало/что делает/Как» + сценарии + флаги/маршруты; первые две строки тела PR — блок атрибуции (см. `prompts/06-integrations.md`); после создания PR: assignee и reviewer `fumensk-sys`.

## 6. Контракт ingest API v1 (последняя редакция = `docs/CONNECTOR.md` §5)

Общие правила: `https://<платформа>/api/ingest/v1/...`; `Authorization: Bearer <токен>`; JSON UTF-8, вложения сырыми байтами (`application/octet-stream`, без base64); `schemaVersion: 1` в каждом JSON, несовместимое = `/v2`; время ISO 8601 UTC; лимиты: JSON до 10 МБ, вложение до 45 МБ, тело до 50 МБ (`INGEST_MAX_BODY_MB`), 600 запросов/мин на токен; ошибки `{ error, code, details? }`.

| Метод | Назначение | Ответ |
|---|---|---|
| `POST /messages` | письмо без содержимого вложений: `connectorId`, `source{key,kind: EXCHANGE_MAILBOX / JOURNAL_DIRECTORY / ARCHIVE_IMPORT}`, `item{key, folder, receivedAt, rawSha256, rawSize}`, `message{messageId, inReplyTo, references, date, subject, from, replyTo, to, cc (без BCC), direction INBOUND/OUTBOUND/INTERNAL/UNKNOWN, text ≤2 млн симв., html ≤5 МБ, attachments[≤100]{partKey, fileName, contentType, size, sha256, contentId, inline, scan{status CLEAN/INFECTED/ERROR/NOT_SCANNED,…}, connectorState SEND/QUARANTINED/REJECTED, connectorReason}}` | 201/200 `{id, state RECEIVING/COMPLETE, duplicate, uploads[{sha256,size}], attachments[{partKey, state AWAITING_UPLOAD/STORED/QUARANTINED/REJECTED, reason}]}` |
| `PUT /blobs/{sha256}` | сырые байты вложения (адресация по содержимому, один раз на sha256) | `{sha256, stored, accepted, rejected}`; 409 `BLOB_NOT_EXPECTED`; 400 при несовпадении хеша/размера; уже хранится → 200 |
| `GET /messages/lookup?source=<key>&item=<key>` | сверка после неясного результата и итоговое подтверждение | всегда 200: `{found:true, id, state, uploads, attachments}` или `{found:false}` |
| `POST /heartbeat` | раз в минуту: `status OK/DEGRADED/STOPPING`, `startedAt`, `sentAt`, `lastSuccessAt`, `queue{pending,uncertain,failed,quarantined}`, `sources[]` | `{receivedAt}` |
| `POST /errors` | до 100 записей, идемпотентно по `key`, `stage FETCH/PARSE/SCAN/SEND/FILE/CONFIG`, `resolvedAt` закрывает | `{accepted}` |

Коды: 400 `VALIDATION_ERROR`/`SHA256_MISMATCH`/`SIZE_MISMATCH`; 401 `MACHINE_UNAUTHORIZED` (коннектор останавливает отправку); 403 `SOURCE_DISABLED`; 404 `FEATURE_DISABLED` (повтор позже); 409 `BLOB_NOT_EXPECTED`; 413 `PAYLOAD_TOO_LARGE`; 429 `RATE_LIMITED` (+`Retry-After`); 5xx `INTERNAL`/`MACHINE_DISABLED` (повтор с нарастающей паузой).
Дедупликация: `source.key`+`item.key` уникальны; та же копия вторым элементом добавляет источник к тому же письму; тот же Message-ID с другим содержимым создаёт отдельное письмо с признаком конфликта, без склейки; без Message-ID ключ строится по отпечатку = sha256(нормализованные Message-ID, дата, адрес отправителя, тема, отсортированные sha256 вложений), текст в отпечаток не входит. Платформа сама проверяет тип по сигнатуре и антивирусный статус и может отклонить вложение `SEND`. HTML хранится только очищенный, внешние картинки вырезаются. Исходный MIME на платформе не хранится; вложения лежат в `UPLOAD_DIR/mail/` по sha256 и ни одним публичным маршрутом не отдаются, позже переезжают в `StoredFile` (`lib/files`, PR-3 чата 1, 12.10).
Env платформы: `UKETRO_FEATURE_INGEST` (выкл. → 404), `INGEST_TOKEN_SHA256` (нет → 503), `INGEST_MAX_BODY_MB` (50).

Эволюция: в сводке 13:31 был более ранний вариант (`PUT /messages/{id}/attachments/{partKey}` с `X-Content-Sha256`, `POST …/complete`, `lookup?source=&itemKey=`, обёртка `withIngestAuth`, список токенов через запятую для ротации). В CONNECTOR.md он заменён на content-addressed `PUT /blobs/{sha256}` без `complete`, параметр `item`, обёртку `withMachine` из контракта платформы. Ротация через несколько хешей в финальном тексте не упомянута.

## 7. Договорённости с другими чатами

- **Чат 1, вариант A (13:38:25Z; контракт платформы v1.1 §8):** `/api/ingest/` исключён из matcher `proxy.ts`; все проверки делает `withMachine` (`lib/api/with-machine.ts`, сигнатура `withMachine(handler, { capability, maxBodyBytes? })`): флаг выключен → 404 `FEATURE_DISABLED`; нет `INGEST_TOKEN_SHA256` → 503 `MACHINE_DISABLED`; Bearer → sha256 → `timingSafeEqual` иначе 401 `MACHINE_UNAUTHORIZED`; rate limit 600/мин по хешу токена → 429 + `Retry-After`; тело: `Content-Length` > лимита → 413 сразу, без длины → поток обрывается на лимите; по умолчанию 50 МБ; без проверки Origin; глобальный лимит для остальных маршрутов не поднимается. Маршруты всё равно регистрируются в `lib/surface/modules/mail.ts` с `access: "machine"`; контрактный тест сверяет их с `app/api/ingest/**/route.ts` и требует, чтобы каждый обработчик был обёрнут в `withMachine`. В nginx для `/api/ingest/`: `client_max_body_size 64m`. PR-2 чата 1 готов к 09.10.
- **Чат 1, `services/` (13:40:05Z):** исключение из корневых `tsconfig.json` и `eslint.config.mjs` уже в PR #1 (https://github.com/fumensk-sys/uk-etro-site/pull/1, ветка `claude/stage2-platform-foundation-4wpuda`, коммит `fc5ad64`). Там же `.github/workflows/connector.yml`: на изменения `services/exchange-connector/**` выполняет внутри пакета `npm ci`, `npm run typecheck`, `npm run lint --if-present`, `npm test` на Node 22 (ubuntu-24.04). PR #1 сливается первым.
- Имя переменной `INGEST_TOKEN_SHA256` по контракту платформы (в брифе встречается `UKETRO_INGEST_TOKEN`, его сессия считала устаревшим); флаг `ingest`. В контракте объявлены также флаги `mail`, `migration`.
- Запись в `decisions.md` от 06.10 «Чат 6 → чат 1: лимит тела…» стояла как «ждёт ответа чата 1»; ответ получен (вариант A). Обновлять реестр — задача руководителя проекта.
- **Ещё не отправлено и не решено:** `Contract.contractNumber @unique` глобально, а номера договоров в двух базах 1С могут совпасть. Предложение: уникальность по паре (организация-арендодатель, номер) или по внешнему id источника; решить до загрузчика договоров (неделя 26–30.10). Есть только в статус-файле. Также в схеме нет поля юрлица-арендодателя.
- Образцы идемпотентного импорта по брифу: `scripts/import-production-catalog.mjs` + `verify-production-catalog.mjs` + `CatalogRevision`, `scripts/import-feedback-leads.mjs` + `Lead.importKey`.

## 8. «Нужно от Заказчика» (передано в тред 13:37:15Z и в статус)

| Что | Строка перечня входов | Срок |
|---|---|---|
| Ответы ИТ-службы на опросный лист (44 вопроса) | 2 | **10.10** |
| Заполненный реестр выгрузок: «Источники» и «Пакеты», хотя бы ожидаемые объёмы | 7 | **10.10** |
| Контакт ИТ-службы и время совместной проверки Exchange | 1, 2 | 10.10 |
| Служебный ящик и правила копирования, служебная учётная запись (минимальные права), VM по требованиям, сетевые правила, цепочка сертификатов УЦ Exchange (.cer), каталог обмена | 12 | **16.10** |
| Выгрузки 1С и срез архива Exchange: предложено **30.10** вместо 06.11, иначе отчёт пробной загрузки сдвигается на 09–13.11 | 16 | **30.10** (предложение) |
| Политика хранения переписки (п. 3.6.9); до утверждения только контрольные данные | 17 | 06.11 |
| Решения по неоднозначным записям миграции | 19 | 25.11 |

К демо 16.10 сессия собиралась показать схему и прототип коннектора на мок-EWS: письмо из контрольного ящика доходит до платформы, повтор без дублей, обрыв и перезапуск без потерь.

## 9. Где именно остановилась сессия

- Последнее действие: Write `docs/CONNECTOR.md` в 13:45:17Z (файл полный). Задача #1 «Write integration docs (CONNECTOR, MIGRATION, MIGRATION-REGISTRY)» в статусе in_progress, #2 и #3 pending. Чеклист треда: «✱ Пишу docs/CONNECTOR.md с контрактом ingest API v1».
- Следующий вызов модели получил 429 (пятичасовой лимит исчерпан, overage отклонён, сброс в 17:20Z). Дальше были только повторы и три прерывания пользователем. Выбор «Вторая ветка» (14:20:43Z) пришёл, но сессия его не обработала: не подтвердила в треде, вторую ветку не создала.
- Не сделано: `docs/MIGRATION.md`, `docs/MIGRATION-REGISTRY.md`, шаблон реестра в docs, `docs/ingest-api/*.json`; весь код ingest API; весь пакет коннектора; коммиты, push, черновики PR; подписка на активность PR; обновление статус-файла после 13:36 (в нём «PR: пока нет», «Нужно от чата 1» ещё в старой формулировке).
- Чтобы продолжить: взять `worklog/06-unpushed/docs/CONNECTOR.md`, создать ветку чата 6 от актуального `main` (после слияния PR #1 влить `main`), закоммитить docs; затем PR ingest API (с заглушкой `withMachine` до PR-2) и отдельная вторая ветка для `services/exchange-connector` по решению пользователя. Обновить статус-файл и ответить в треде на выбор «Вторая ветка».

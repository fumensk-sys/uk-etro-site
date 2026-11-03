# Примеры API приёма v1

Контракт описан в `docs/CONNECTOR.md`, раздел 5. Здесь лежат полные примеры запросов и ответов. Тесты платформы (`tests/ingest-api-examples.test.ts`) проверяют их по zod-схемам из `lib/mail/ingest/schema.ts`. Пакет коннектора проверяет те же файлы своими схемами. Если меняется контракт, меняются и примеры, и тесты обеих сторон.

| Файл | Запрос или ответ |
|---|---|
| `message-request.json` | `POST /api/ingest/v1/messages`: письмо с чистым PDF и заражённым вложением |
| `message-response.json` | ответ `201`: платформа ждёт PDF, заражённое вложение в карантине |
| `attachment-2.bin` | тело `PUT /api/ingest/v1/blobs/{sha256}` для вложения с `partKey` 2 |
| `blob-response.json` | ответ на `PUT /blobs/{sha256}` |
| `lookup-response-found.json`, `lookup-response-not-found.json` | ответы `GET /messages/lookup` |
| `heartbeat-request.json`, `heartbeat-response.json` | `POST /heartbeat` |
| `errors-request.json`, `errors-response.json` | `POST /errors` |
| `error-response.json` | формат ошибки, пример для `401` |

Адреса, ящики и идентификаторы вымышленные. Реальных данных Заказчика здесь нет.

import type { RouteRule } from "../types"

// Маршруты модуля «mail». Владелец: чат 6. Формат — контракт платформы, раздел 8.
// /api/ingest/* — машинная поверхность коннектора Exchange: вне matcher proxy, проверки в withMachine.
export const routes: RouteRule[] = [
  { path: "/api/ingest/v1/messages", methods: ["POST"], access: "machine", capability: "ingest" },
  { path: "/api/ingest/v1/messages/lookup", methods: ["GET"], access: "machine", capability: "ingest" },
  { path: "/api/ingest/v1/blobs/:sha256", methods: ["PUT"], access: "machine", capability: "ingest" },
  { path: "/api/ingest/v1/heartbeat", methods: ["POST"], access: "machine", capability: "ingest" },
  { path: "/api/ingest/v1/errors", methods: ["POST"], access: "machine", capability: "ingest" },
  // /api/connector/* — служебный контур LAN-шлюза (relay писем EmailOutbox), та же защита withMachine.
  { path: "/api/connector/v1/email-outbox/claim", methods: ["POST"], access: "machine", capability: "ingest" },
  { path: "/api/connector/v1/email-outbox/result", methods: ["POST"], access: "machine", capability: "ingest" },
  // Переписка (ТЗ 3.6.4–3.6.5): только уполномоченные сотрудники — ADMIN и договорной отдел; мастер и арендатор — 404.
  { path: "/api/mail/messages", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/mail/mailbox-tags", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/mail/domain-autolink", methods: ["GET", "POST", "PATCH", "DELETE"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/mail/domain-autolink/backfill", methods: ["GET", "POST"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/mail/link-targets", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  // Полное удаление тестового письма — только ADMIN (договорному отделу 404).
  { path: "/api/mail/messages/:id", methods: ["DELETE"], access: ["ADMIN"], capability: "mail" },
  { path: "/api/mail/messages/:id", methods: ["GET", "PATCH"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/mail/messages/:id/attachments/:attachmentId", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/mail/messages/:id/attachments/:attachmentId/preview", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/mail/messages/:id/links", methods: ["POST"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/mail/messages/:id/links/:linkId", methods: ["DELETE"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/mail/messages/:id/create-request", methods: ["POST"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  // Публикация письма арендатору (сценарий 9): только ADMIN и договорной отдел; арендатор читает лишь опубликованное ему.
  { path: "/api/mail/messages/:id/publish", methods: ["GET", "POST"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/mail/messages/:id/publish/:pubId", methods: ["DELETE"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/api/tenant/published-mail", methods: ["GET"], access: ["TENANT"], capability: "mail" },
  { path: "/api/tenant/published-mail/:pubId/attachments/:attachmentId", methods: ["GET"], access: ["TENANT"], capability: "mail" },
  // Экраны переписки (чат 6, фронтенд): очередь разбора и панель коннектора (только ADMIN, флаг ingest).
  { path: "/admin/mail", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/admin/mail/queue", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"], capability: "mail" },
  { path: "/admin/connector", methods: ["GET"], access: ["ADMIN"], capability: "ingest" },
  // Состояние коннектора для кнопки «Обновить статус» (п. 5.3 handoff): только ADMIN, без секретов.
  { path: "/api/admin/connector/status", methods: ["GET"], access: ["ADMIN"], capability: "ingest" },
]

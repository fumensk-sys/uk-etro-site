import type { RouteRule } from "../types"

// Маршруты модуля «notifications». Владелец: чат 4. Формат — контракт платформы, раздел 8.
// Страница ленты арендатора /dashboard/notifications описана в правилах Этапа 1 (lib/stage1-surface.ts).
export const routes: RouteRule[] = [
  // Лента сотрудников УК в кабинете /admin; кабинет /employee подключит компонент ленты у себя (чат 3).
  { path: "/admin/notifications", methods: ["GET"], access: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"], capability: "notifications" },
  // Лента уведомлений (ТЗ 3.3.1, 3.3.5): каждый видит только свои уведомления.
  { path: "/api/notifications", methods: ["GET"], access: "authenticated", capability: "notifications" },
  { path: "/api/notifications/unread-count", methods: ["GET"], access: "authenticated", capability: "notifications" },
  { path: "/api/notifications/read", methods: ["POST"], access: "authenticated", capability: "notifications" },
  // Веб-уведомления (ТЗ 3.3.4): подписка только своего браузера и сеанса.
  { path: "/api/push/config", methods: ["GET"], access: "authenticated", capability: "notifications" },
  { path: "/api/push/subscribe", methods: ["POST"], access: "authenticated", capability: "notifications" },
  { path: "/api/push/unsubscribe", methods: ["POST"], access: "authenticated", capability: "notifications" },
  // Правила уведомлений (ТЗ 3.3.2) настраивает администратор.
  { path: "/admin/notification-rules", methods: ["GET"], access: ["ADMIN"], capability: "notifications" },
  { path: "/api/admin/notification-rules", methods: ["GET"], access: ["ADMIN"], capability: "notifications" },
  { path: "/api/admin/notification-rules/:eventType", methods: ["PUT", "DELETE"], access: ["ADMIN"], capability: "notifications" },
  // Журнал почтовой очереди (п. 5.2 handoff): только ADMIN; тело письма наружу не отдаётся.
  { path: "/api/admin/email-outbox", methods: ["GET"], access: ["ADMIN"], capability: "notifications" },
  { path: "/api/admin/email-outbox/:id/retry", methods: ["POST"], access: ["ADMIN"], capability: "notifications" },
]

import type { RouteRule } from "../types"

// Маршруты платформы Этапа 2. Владелец: чат 1. Формат — контракт платформы, раздел 8.
export const routes: RouteRule[] = [
  // Подразделения ТЗ 2.3: справочник ведёт администратор.
  { path: "/admin/departments", methods: ["GET"], access: ["ADMIN"], capability: "departments" },
  { path: "/api/departments", methods: ["GET", "POST"], access: ["ADMIN"], capability: "departments" },
  { path: "/api/departments/:id", methods: ["PATCH"], access: ["ADMIN"], capability: "departments" },
  // Журнал действий (контракт платформы, раздел 5): только ADMIN.
  { path: "/admin/audit", methods: ["GET"], access: ["ADMIN"], capability: "audit" },
  { path: "/api/audit", methods: ["GET"], access: ["ADMIN"], capability: "audit" },
  // Протокол настройки (ТЗ 1.3): рабочее время и пороги сроков, правило 29–31, правила начислений — только ADMIN.
  // Экран /admin/settings открывается вместе с модулем уведомлений (сроки и пороги — его настройки).
  { path: "/admin/settings", methods: ["GET"], access: ["ADMIN"], capability: "notifications" },
  { path: "/api/admin/settings", methods: ["GET"], access: ["ADMIN"] },
  { path: "/api/admin/settings/:key", methods: ["GET", "PATCH"], access: ["ADMIN"] },
  // Файлы модулей: права проверяет обработчик (PUBLIC — всем, PRIVATE — assertCanAccess на владельца).
  { path: "/api/files/:id", methods: ["GET"], access: "public" },
  // Постраничный предпросмотр PDF в WebP для мобильных: только с сессией + assertCanAccess в обработчике.
  { path: "/api/files/:id/preview", methods: ["GET"], access: "authenticated" },
]

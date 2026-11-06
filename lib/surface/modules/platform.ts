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
  // Файлы модулей: права проверяет обработчик (PUBLIC — всем, PRIVATE — assertCanAccess на владельца).
  { path: "/api/files/:id", methods: ["GET"], access: "public" },
]

import type { RouteRule } from "../types"

// Маршруты платформы Этапа 2. Владелец: чат 1. Формат — контракт платформы, раздел 8.
export const routes: RouteRule[] = [
  // Подразделения ТЗ 2.3: справочник ведёт администратор.
  { path: "/admin/departments", methods: ["GET"], access: ["ADMIN"], capability: "departments" },
  { path: "/api/departments", methods: ["GET", "POST"], access: ["ADMIN"], capability: "departments" },
  { path: "/api/departments/:id", methods: ["PATCH"], access: ["ADMIN"], capability: "departments" },
]

import type { RouteRule } from "../types"

// Маршруты модуля «services» (витрина ТЗ 3.1.1). Владелец: чат 2. Формат — контракт платформы, раздел 8.
// Публичные страницы /services вне matcher proxy.ts: при выключенном флаге их закрывает сама страница.
export const routes: RouteRule[] = [
  { path: "/services/*", methods: ["GET"], access: "public", capability: "services" },
  { path: "/api/services", methods: ["GET", "POST"], access: ["ADMIN"], capability: "services" },
  { path: "/api/services/:id", methods: ["PATCH"], access: ["ADMIN"], capability: "services" },
  { path: "/admin/services", methods: ["GET"], access: ["ADMIN"], capability: "services" },
]

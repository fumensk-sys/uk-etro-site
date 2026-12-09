import type { RouteRule } from "../types"

// Маршруты модуля «migration». Владелец: чат 6. Формат — контракт платформы, раздел 8.
export const routes: RouteRule[] = [
  // Реестр контрагентов и договоров из 1С (ТЗ 3.8, 3.6.4): только чтение, ADMIN и договорной отдел.
  { path: "/api/counterparties", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"] },
  { path: "/api/counterparties/:id", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"] },
  // Создание учётной записи арендатора для контрагента (в т. ч. из окна публикации письма): только ADMIN.
  { path: "/api/admin/counterparties/:id/tenant-account", methods: ["POST"], access: ["ADMIN"] },
  // Экраны реестра контрагентов (чат 6, фронтенд).
  { path: "/admin/counterparties", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"] },
  { path: "/admin/counterparties/:id", methods: ["GET"], access: ["ADMIN", "CONTRACT_OFFICER"] },
]

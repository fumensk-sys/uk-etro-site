import type { RouteRule } from "../types"

// Маршруты модуля «premises». Владелец: чат 5. Формат — контракт платформы, раздел 8.
// Доступность помещений (ТЗ 3.7) за флагом premiseAvailability. Статические пути — раньше :id.
const VIEW = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"] as const
// Подтверждение готовности — уполномоченный сотрудник (ТЗ 3.7.2).
const READINESS = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"] as const
const MANAGE = ["ADMIN"] as const

export const routes: RouteRule[] = [
  { path: "/api/premises/availability", methods: ["GET"], access: VIEW, capability: "premiseAvailability" },
  { path: "/api/premises/display-rule", methods: ["GET"], access: VIEW, capability: "premiseAvailability" },
  { path: "/api/premises/display-rule", methods: ["PUT"], access: MANAGE, capability: "premiseAvailability" },
  { path: "/api/premises/:id/availability", methods: ["PATCH"], access: MANAGE, capability: "premiseAvailability" },
  { path: "/api/premises/:id/readiness", methods: ["POST"], access: READINESS, capability: "premiseAvailability" },
  { path: "/admin/availability", methods: ["GET"], access: VIEW, capability: "premiseAvailability" },
]

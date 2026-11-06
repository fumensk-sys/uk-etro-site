import type { RouteRule } from "../types"

// Маршруты модуля «paidWorks» (платные работы ТЗ 3.4). Владелец: чат 2. Формат — контракт платформы, раздел 8.
// Суммы и финансовые вложения видят только ADMIN и CONTRACT_OFFICER (ТЗ 3.4.3).
const OFFICERS = ["ADMIN", "CONTRACT_OFFICER"] as const

export const routes: RouteRule[] = [
  { path: "/api/paid-works", methods: ["GET"], access: OFFICERS, capability: "paidWorks" },
  { path: "/api/paid-works/:requestId", methods: ["GET", "PATCH"], access: OFFICERS, capability: "paidWorks" },
  { path: "/admin/paid-works", methods: ["GET"], access: OFFICERS, capability: "paidWorks" },
]

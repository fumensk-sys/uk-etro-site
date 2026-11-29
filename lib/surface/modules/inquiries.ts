import { STAFF_ROLES } from "../../role-policy"
import type { RouteRule } from "../types"

// Маршруты модуля «inquiries» (обращения ТЗ 3.1.2–3.1.3). Владелец: чат 2. Формат — контракт платформы, раздел 8.
// Точные пути раньше общего /api/inquiries/:id: первое совпавшее правило решает.
export const routes: RouteRule[] = [
  { path: "/api/inquiries/form-token", methods: ["GET"], access: "public", capability: "inquiries" },
  { path: "/api/inquiries/routing-rules", methods: ["GET", "POST"], access: ["ADMIN"], capability: "inquiries" },
  { path: "/api/inquiries/routing-rules/:id", methods: ["PATCH", "DELETE"], access: ["ADMIN"], capability: "inquiries" },
  { path: "/api/inquiries", methods: ["POST"], access: "public", capability: "inquiries" },
  { path: "/api/inquiries", methods: ["GET"], access: STAFF_ROLES, capability: "inquiries" },
  // Полное удаление тестового/ошибочного обращения — только ADMIN; остальным 404.
  { path: "/api/inquiries/:id", methods: ["DELETE"], access: ["ADMIN"], capability: "inquiries" },
  { path: "/api/inquiries/:id", methods: ["GET", "PATCH"], access: STAFF_ROLES, capability: "inquiries" },
  { path: "/api/inquiries/:id/request", methods: ["POST"], access: STAFF_ROLES, capability: "inquiries" },
  { path: "/admin/inquiries/*", methods: ["GET"], access: STAFF_ROLES, capability: "inquiries" },
]

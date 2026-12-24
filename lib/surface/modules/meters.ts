import type { RouteRule } from "../types"

// Маршруты модуля «meters». Владелец: чат 5. Формат — контракт платформы, раздел 8.
// Грубый фильтр по ролям; права на прибор проверяет lib/billing/meters-service.ts.
const STAFF = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"] as const
const VIEW = [...STAFF, "TENANT"] as const
const SUBMIT = ["ADMIN", "DEPT_HEAD", "EMPLOYEE", "TENANT"] as const
const EMPLOYEE_CABINET = ["EMPLOYEE", "DEPT_HEAD"] as const
const MANAGE = ["ADMIN"] as const
// Тарифы, расчёты, выгрузки и общая очередь проверки: денежные данные и проверка чужих показаний закрыты для EMPLOYEE.
const BILLING = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"] as const

export const routes: RouteRule[] = [
  { path: "/api/meters", methods: ["GET"], access: VIEW, capability: "meters" },
  { path: "/api/meters", methods: ["POST"], access: MANAGE, capability: "meters" },
  { path: "/api/meters/readings", methods: ["GET"], access: BILLING, capability: "meters" },
  { path: "/api/meters/options", methods: ["GET"], access: STAFF, capability: "meters" },
  { path: "/api/meters/photos", methods: ["POST"], access: SUBMIT, capability: "meters" },
  { path: "/api/meters/export", methods: ["GET"], access: BILLING, capability: "meters" },
  { path: "/api/meters/:id", methods: ["GET"], access: VIEW, capability: "meters" },
  { path: "/api/meters/:id", methods: ["PATCH"], access: MANAGE, capability: "meters" },
  { path: "/api/meters/:id/shares", methods: ["PUT"], access: MANAGE, capability: "meters" },
  { path: "/api/meters/:id/readings", methods: ["GET"], access: VIEW, capability: "meters" },
  { path: "/api/meters/:id/readings", methods: ["POST"], access: SUBMIT, capability: "meters" },
  { path: "/api/meters/:id/readings/:readingId", methods: ["PATCH"], access: SUBMIT, capability: "meters" },
  { path: "/api/meters/:id/events", methods: ["GET"], access: VIEW, capability: "meters" },
  { path: "/api/meters/:id/events", methods: ["POST"], access: MANAGE, capability: "meters" },
  { path: "/api/meters/:id/events/:eventId", methods: ["PATCH"], access: MANAGE, capability: "meters" },
  { path: "/api/meters/:id/consumption", methods: ["GET"], access: VIEW, capability: "meters" },
  { path: "/api/premises/:id/meters", methods: ["GET"], access: VIEW, capability: "meters" },
  { path: "/api/tariffs", methods: ["GET"], access: BILLING, capability: "meters" },
  { path: "/api/tariffs", methods: ["POST"], access: MANAGE, capability: "meters" },
  { path: "/api/tariffs/:id", methods: ["PATCH"], access: MANAGE, capability: "meters" },
  { path: "/api/charges", methods: ["GET"], access: BILLING, capability: "meters" },
  { path: "/api/charges", methods: ["POST"], access: MANAGE, capability: "meters" },
  { path: "/api/charges/:id", methods: ["GET"], access: BILLING, capability: "meters" },
  { path: "/api/charges/:id", methods: ["PATCH"], access: MANAGE, capability: "meters" },
  { path: "/api/charges/:id/export", methods: ["GET"], access: BILLING, capability: "meters" },
  // Экраны: мобильный ввод показаний в кабинете мастера, реестр и карточка прибора — персоналу, тарифы и начисления — без исполнителя.
  { path: "/employee/meters", methods: ["GET"], access: EMPLOYEE_CABINET, capability: "meters" },
  { path: "/admin/meters", methods: ["GET"], access: STAFF, capability: "meters" },
  { path: "/admin/meters/:id", methods: ["GET"], access: STAFF, capability: "meters" },
  { path: "/admin/tariffs", methods: ["GET"], access: BILLING, capability: "meters" },
  { path: "/admin/charges", methods: ["GET"], access: BILLING, capability: "meters" },
  { path: "/admin/charges/:id", methods: ["GET"], access: BILLING, capability: "meters" },
]

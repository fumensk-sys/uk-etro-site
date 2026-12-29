import assert from "node:assert/strict"
import test from "node:test"
import { buildInventory } from "../scripts/audit/rbac-inventory"

// Аудит RBAC (Этап 2, п. 3.7): каждый API-маршрут имеет явное решение поверхности; без сессии открыты
// только перечисленные; финансы и переписка закрыты для мастера и арендатора. Новый маршрут без правила
// в lib/surface/modules/*.ts или lib/stage1-surface.ts уронит этот тест.
const inventory = buildInventory()
const key = (entry: { method: string; path: string }) => `${entry.method} ${entry.path}`

const PUBLIC = new Set([
  "POST /api/auth/login",
  "GET /api/auth/logout",
  "POST /api/auth/logout",
  "POST /api/auth/password-reset/confirm",
  "POST /api/auth/password-reset/request",
  "POST /api/feedback",
  "POST /api/leads",
  "POST /api/inquiries",
  "GET /api/inquiries/form-token",
  // Права проверяет обработчик: PUBLIC-файл всем, PRIVATE — decideAccess по объекту-владельцу.
  "GET /api/files/:id",
  "GET /api/health/live",
  "GET /api/health/ready",
  "GET /api/public/catalog-photos/:hash",
  // Оценка по одноразовой ссылке из письма (токен проверяет обработчик).
  "POST /api/requests/:id/rating",
])

// Закрыты прокси (404): машинный контур (свой withMachine, вне matcher proxy) и маршруты Этапа 1,
// выведенные из эксплуатации.
const MACHINE = /^\/api\/(ingest|connector)\//
const RETIRED = new Set([
  "POST /api/auth/register",
  "GET /api/buildings/:id",
  "PUT /api/buildings/:id",
  "DELETE /api/buildings/:id",
  "GET /api/buildings",
  "POST /api/buildings",
  "GET /api/contracts/:id/documents",
  "PUT /api/contracts/:id",
  "DELETE /api/contracts/:id",
  "GET /api/contracts",
  "POST /api/contracts",
  "GET /api/documents/:id/download",
  "POST /api/documents/:id/send",
  "POST /api/documents/upload",
  "PATCH /api/leads/:id/approve",
  "DELETE /api/premises/:id/photos/:photoId",
  "GET /api/premises/:id/photos",
  "POST /api/premises/:id/photos",
  "PATCH /api/premises/:id/photos",
  "PUT /api/premises/:id",
  "DELETE /api/premises/:id",
  "POST /api/premises",
  "GET /api/uploads/:filename",
  "PUT /api/users/me",
  "GET /api/webhooks/sbis",
  "POST /api/webhooks/sbis",
])

test("inventory covers every API route file", () => {
  assert.ok(inventory.length > 100, `маршрутов: ${inventory.length}`)
  assert.ok(inventory.some((entry) => entry.path === "/api/admin/settings/:key" && entry.method === "PATCH"))
})

test("only the listed routes are reachable without a session", () => {
  const open = inventory.filter((entry) => entry.surface === "public").map(key).sort()
  assert.deepEqual(open, [...PUBLIC].sort())
})

test("closed routes are either the machine contour or retired Stage 1 routes", () => {
  const closed = inventory.filter((entry) => entry.surface === "notFound")
  for (const entry of closed) {
    assert.ok(MACHINE.test(entry.path) || RETIRED.has(key(entry)), `маршрут без правила поверхности: ${key(entry)}`)
  }
  for (const entry of inventory.filter((item) => MACHINE.test(item.path))) {
    assert.equal(entry.surface, "notFound", `${key(entry)}: машинный маршрут не должен открываться сессией`)
    assert.match(entry.guard, /^machine/, key(entry))
  }
})

test("financial data, contracts and settings are closed to the field employee and tenants", () => {
  const financial = /^\/api\/(tariffs|charges|paid-works|admin\/contracts|admin\/settings|admin\/reports|audit|users$|users\/:id|departments|meters\/export)/
  for (const entry of inventory.filter((item) => financial.test(item.path))) {
    for (const role of ["EMPLOYEE", "TENANT"]) {
      assert.ok(!entry.roles.includes(role), `${key(entry)} открыт роли ${role}`)
    }
  }
})

test("correspondence and the 1C registry: only ADMIN and the contracts department", () => {
  const restricted = inventory.filter((entry) => /^\/api\/(mail|counterparties)/.test(entry.path))
  assert.ok(restricted.length >= 7)
  for (const entry of restricted) {
    // Полное удаление тестового письма — только ADMIN (задача владельца), остальное — ADMIN и договорной отдел.
    if (entry.method === "DELETE" && entry.path === "/api/mail/messages/:id") {
      assert.deepEqual(entry.roles, ["ADMIN"], key(entry))
      continue
    }
    assert.deepEqual([...entry.roles].sort(), ["ADMIN", "CONTRACT_OFFICER"], key(entry))
  }
})

test("rental desk properties, contracts and tenant documents: ADMIN and CONTRACT_OFFICER, DELETE stays ADMIN-only", () => {
  const rentalDeskExact = new Set([
    "GET /api/admin/properties",
    "POST /api/admin/properties",
    "PATCH /api/admin/properties/:id",
    "GET /api/admin/properties/:id/photos",
    "POST /api/admin/properties/:id/photos",
    "GET /api/admin/properties/:id/photos/:photoId",
    "DELETE /api/admin/properties/:id/photos/:photoId",
    "GET /api/admin/contracts",
    "POST /api/admin/contracts",
    "PATCH /api/admin/contracts/:id",
    "POST /api/admin/documents/:id/replace",
    "POST /api/tenant-documents",
  ])
  for (const routeKey of rentalDeskExact) {
    const entry = inventory.find((item) => key(item) === routeKey)
    assert.ok(entry, `отсутствует маршрут: ${routeKey}`)
    assert.deepEqual([...entry.roles].sort(), ["ADMIN", "CONTRACT_OFFICER"], routeKey)
  }

  for (const routeKey of ["GET /api/tenant-documents", "GET /api/tenant-documents/:id/download"]) {
    const entry = inventory.find((item) => key(item) === routeKey)
    assert.ok(entry, `отсутствует маршрут: ${routeKey}`)
    assert.deepEqual([...entry.roles].sort(), ["ADMIN", "CONTRACT_OFFICER", "TENANT"], routeKey)
  }

  const deleteDoc = inventory.find((item) => key(item) === "DELETE /api/tenant-documents/:id")
  assert.ok(deleteDoc)
  assert.deepEqual(deleteDoc.roles, ["ADMIN"], "удаление документа из БД — только ADMIN")
})

test("field employee meter boundaries: read active meters and submit readings with photo, no management or billing", () => {
  const allowedForEmployee = [
    "GET /api/meters",
    "GET /api/meters/options",
    "GET /api/meters/:id",
    "GET /api/meters/:id/readings",
    "POST /api/meters/photos",
    "POST /api/meters/:id/readings",
    "PATCH /api/meters/:id/readings/:readingId",
  ]
  for (const routeKey of allowedForEmployee) {
    const entry = inventory.find((item) => key(item) === routeKey)
    assert.ok(entry, `отсутствует маршрут: ${routeKey}`)
    assert.ok(entry.roles.includes("EMPLOYEE"), `${routeKey} должен быть открыт EMPLOYEE`)
  }

  const deniedForEmployee = [
    "POST /api/meters",
    "PATCH /api/meters/:id",
    "PUT /api/meters/:id/shares",
    "POST /api/meters/:id/events",
    "PATCH /api/meters/:id/events/:eventId",
    "GET /api/meters/readings",
    "GET /api/meters/export",
    "GET /api/tariffs",
    "POST /api/tariffs",
    "PATCH /api/tariffs/:id",
    "GET /api/charges",
    "POST /api/charges",
    "GET /api/charges/:id",
    "PATCH /api/charges/:id",
    "GET /api/charges/:id/export",
  ]
  for (const routeKey of deniedForEmployee) {
    const entry = inventory.find((item) => key(item) === routeKey)
    assert.ok(entry, `отсутствует маршрут: ${routeKey}`)
    assert.ok(!entry.roles.includes("EMPLOYEE"), `${routeKey} не должен быть открыт EMPLOYEE`)
  }

  const uploadAttachment = inventory.find((item) => key(item) === "POST /api/requests/:id/attachments")
  assert.ok(uploadAttachment)
  assert.deepEqual([...uploadAttachment.roles].sort(), ["ADMIN", "CONTRACT_OFFICER", "DEPT_HEAD", "TENANT"])
})

test("staff-only and admin-only write routes", () => {
  const rentalDeskWrites = new Set([
    "POST /api/admin/properties",
    "PATCH /api/admin/properties/:id",
    "POST /api/admin/properties/:id/photos",
    "DELETE /api/admin/properties/:id/photos/:photoId",
    "POST /api/admin/contracts",
    "PATCH /api/admin/contracts/:id",
    "POST /api/admin/documents/:id/replace",
  ])
  const adminWrites = inventory.filter(
    (entry) =>
      entry.method !== "GET" &&
      entry.surface !== "notFound" &&
      !rentalDeskWrites.has(key(entry)) &&
      /^\/api\/(admin\/|services|work-types|tariffs|charges|departments|users|inquiries\/routing-rules|meters$|meters\/:id$|meters\/:id\/(events|shares))/.test(entry.path),
  )
  assert.ok(adminWrites.length > 10)
  for (const entry of adminWrites) assert.deepEqual(entry.roles, ["ADMIN"], key(entry))
})

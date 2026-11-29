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

test("staff-only and admin-only write routes", () => {
  const adminWrites = inventory.filter(
    (entry) =>
      entry.method !== "GET" &&
      entry.surface !== "notFound" &&
      /^\/api\/(admin\/|services|work-types|tariffs|charges|departments|users|inquiries\/routing-rules|meters$|meters\/:id$|meters\/:id\/(events|shares))/.test(entry.path),
  )
  assert.ok(adminWrites.length > 10)
  for (const entry of adminWrites) assert.deepEqual(entry.roles, ["ADMIN"], key(entry))
})

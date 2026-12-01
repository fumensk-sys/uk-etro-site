import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"

// Сценарий 12 ТЗ 5.1 прямыми запросами к маршрутам заявок Этапа 1 с настоящими сессиями.
// Заявка чужого подразделения → 404, своего → 200 (контракт платформы, разделы 1 и 4).
const uploadDir = mkdtempSync(join(tmpdir(), "uketro-itest-uploads-"))
process.env.UPLOAD_DIR = uploadDir
process.env.UKETRO_FEATURE_HELPDESK = "true"
process.env.UKETRO_FEATURE_DEPARTMENTS = "true"
process.env.APP_BASE_URL = "http://127.0.0.1:3000"

const prisma = new PrismaClient()
const tag = `acc-${Date.now()}`
const ids: Record<string, string> = {}
const cookies: Record<string, string> = {}

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
let routes: {
  list: Handler
  get: Handler
  patch: Handler
  status: Handler
  attachment: Handler
  comments: Handler
}

async function user(key: string, role: "ADMIN" | "DEPT_HEAD" | "CONTRACT_OFFICER" | "EMPLOYEE" | "TENANT", departmentId: string | null = null) {
  const row = await prisma.user.create({
    data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Тест", phone: "+70000000000", role, departmentId },
  })
  ids[key] = row.id
  const { createUserSession } = await import("../../lib/auth/session-service")
  const session = await createUserSession({ userId: row.id, role, sessionVersion: 1, ipAddress: null, userAgent: null })
  cookies[key] = `uketro_session=${session.cookieValue}`
}

function call(handler: Handler, who: string, url: string, params: Record<string, string>, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set("cookie", cookies[who])
  headers.set("origin", "http://127.0.0.1:3000")
  return handler(new Request(`http://127.0.0.1:3000${url}`, { ...init, headers }), { params: Promise.resolve(params) })
}

before(async () => {
  const maintenance = await prisma.department.create({ data: { name: `Эксплуатация ${tag}`, kind: "MAINTENANCE" } })
  const contracts = await prisma.department.create({ data: { name: `Договорной ${tag}`, kind: "CONTRACTS" } })
  ids.maintenance = maintenance.id
  ids.contracts = contracts.id
  await user("admin", "ADMIN")
  await user("head", "DEPT_HEAD", maintenance.id)
  await user("officer", "CONTRACT_OFFICER", contracts.id)
  await user("master", "EMPLOYEE", maintenance.id)
  await user("other", "EMPLOYEE", maintenance.id)
  await user("tenant", "TENANT")
  await prisma.department.update({ where: { id: maintenance.id }, data: { headId: ids.head } })

  const building = await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })
  ids.building = building.id
  const premise = await prisma.premise.create({ data: { buildingId: building.id, number: "1", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant } })
  const base = { premiseId: premise.id, authorId: ids.tenant, type: "other", priority: "MEDIUM" as const, status: "NEW" as const, description: "—", slaDeadline: new Date(Date.now() + 86_400_000) }
  ids.reqMaintenance = (await prisma.request.create({ data: { ...base, subject: "Эксплуатация", departmentId: maintenance.id, assignedToId: ids.master } })).id
  ids.reqContracts = (await prisma.request.create({ data: { ...base, subject: "Договорной", departmentId: contracts.id } })).id
  ids.reqNoDept = (await prisma.request.create({ data: { ...base, subject: "Без подразделения" } })).id
  ids.reqCleaning = (await prisma.request.create({ data: { ...base, type: "CLEANING", subject: "Клининг без подразделения" } })).id
  writeFileSync(join(uploadDir, `${tag}.jpg`), Buffer.from("jpeg"))
  ids.attachment = (await prisma.requestAttachment.create({ data: { requestId: ids.reqContracts, fileUrl: `/api/uploads/${tag}.jpg`, fileName: "photo.jpg" } })).id

  routes = {
    list: (await import("../../app/api/requests/route")).GET as unknown as Handler,
    get: (await import("../../app/api/requests/[id]/route")).GET as unknown as Handler,
    patch: (await import("../../app/api/requests/[id]/route")).PATCH as unknown as Handler,
    status: (await import("../../app/api/requests/[id]/status/route")).PATCH as unknown as Handler,
    attachment: (await import("../../app/api/requests/[id]/attachments/[attachmentId]/route")).GET as unknown as Handler,
    comments: (await import("../../app/api/requests/[id]/comments/route")).POST as unknown as Handler,
  }
})

after(async () => {
  const userIds = Object.entries(ids).filter(([key]) => ["admin", "head", "officer", "master", "other", "tenant"].includes(key)).map(([, id]) => id)
  await prisma.requestAttachment.deleteMany({ where: { request: { premise: { buildingId: ids.building } } } })
  await prisma.requestComment.deleteMany({ where: { request: { premise: { buildingId: ids.building } } } })
  await prisma.request.deleteMany({ where: { premise: { buildingId: ids.building } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.department.updateMany({ where: { id: { in: [ids.maintenance, ids.contracts] } }, data: { headId: null } })
  await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.securityAuditEvent.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.department.deleteMany({ where: { id: { in: [ids.maintenance, ids.contracts] } } })
  await prisma.$disconnect()
})

const get = (who: string, id: string) => call(routes.get, who, `/api/requests/${id}`, { id })
const assign = (who: string, id: string, assignedToId: string) =>
  call(routes.patch, who, `/api/requests/${id}`, { id }, { method: "PATCH", body: JSON.stringify({ assignedToId }), headers: { "content-type": "application/json" } })
const setStatus = (who: string, id: string) =>
  call(routes.status, who, `/api/requests/${id}/status`, { id }, { method: "PATCH", body: JSON.stringify({ status: "in_progress" }), headers: { "content-type": "application/json" } })

async function listedIds(who: string) {
  const response = await call(routes.list, who, "/api/requests", {})
  assert.equal(response.status, 200)
  const body = (await response.json()) as { requests: Array<{ id: string }> }
  return body.requests.map((row) => row.id).filter((id) => [ids.reqMaintenance, ids.reqContracts, ids.reqNoDept].includes(id)).sort()
}

test("CONTRACT_OFFICER: foreign request GET, PATCH and status → 404; own department → 200", async () => {
  assert.equal((await get("officer", ids.reqMaintenance)).status, 404)
  assert.equal((await assign("officer", ids.reqMaintenance, ids.master)).status, 404)
  assert.equal((await setStatus("officer", ids.reqMaintenance)).status, 404)
  assert.equal((await get("officer", ids.reqContracts)).status, 200)
  assert.deepEqual(await listedIds("officer"), [ids.reqContracts])
  // Свою заявку договорной отдел видит, но статус не меняет и исполнителя не назначает.
  assert.equal((await setStatus("officer", ids.reqContracts)).status, 403)
  assert.equal((await assign("officer", ids.reqContracts, ids.master)).status, 403)
})

test("CONTRACT_OFFICER sees a foreign paid work while its route is in the queue, only with the module on", async () => {
  await prisma.request.update({ where: { id: ids.reqMaintenance }, data: { paidWorkStatus: "APPROVED_BEFORE_PAYMENT", status: "ACCEPTED" } })
  try {
    assert.equal((await get("officer", ids.reqMaintenance)).status, 404, "module off: as before")
    process.env.UKETRO_FEATURE_PAID_WORKS = "true"
    assert.equal((await get("officer", ids.reqMaintenance)).status, 200)
    assert.deepEqual(await listedIds("officer"), [ids.reqContracts, ids.reqMaintenance].sort())
    // Видеть не значит вести: статус и исполнителя договорной отдел не меняет.
    assert.equal((await assign("officer", ids.reqMaintenance, ids.other)).status, 403)
    await prisma.request.update({ where: { id: ids.reqMaintenance }, data: { paidWorkStatus: "APPROVED_PAID" } })
    assert.equal((await get("officer", ids.reqMaintenance)).status, 404, "paid and closed: out of the queue")
  } finally {
    delete process.env.UKETRO_FEATURE_PAID_WORKS
    await prisma.request.update({ where: { id: ids.reqMaintenance }, data: { paidWorkStatus: "NOT_REQUIRED", status: "NEW" } })
  }
})

test("DEPT_HEAD: other department → 404, own department → 200 and can assign", async () => {
  assert.equal((await get("head", ids.reqContracts)).status, 404)
  // Заявка без подразделения видна руководителю по категории («прочее» — эксплуатация), чужой категории — нет.
  assert.equal((await get("head", ids.reqNoDept)).status, 200)
  assert.equal((await get("head", ids.reqCleaning)).status, 404)
  assert.equal((await get("head", ids.reqMaintenance)).status, 200)
  assert.equal((await assign("head", ids.reqMaintenance, ids.other)).status, 200)
  assert.deepEqual(await listedIds("head"), [ids.reqMaintenance, ids.reqNoDept].sort())
  // Исполнитель — только сотрудник своего подразделения: договорной отдел и арендатор не подходят.
  assert.equal((await assign("head", ids.reqMaintenance, ids.officer)).status, 400)
  assert.equal((await assign("head", ids.reqMaintenance, ids.tenant)).status, 400)
  // Без подразделения заявка при назначении переходит в подразделение руководителя.
  assert.equal((await assign("head", ids.reqNoDept, ids.master)).status, 200)
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: ids.reqNoDept } })).departmentId, ids.maintenance)
  await prisma.request.update({ where: { id: ids.reqNoDept }, data: { departmentId: null, assignedToId: null, status: "NEW" } })
  await prisma.request.update({ where: { id: ids.reqMaintenance }, data: { assignedToId: ids.master } })
})

test("EMPLOYEE with departments on: only requests assigned to them; cannot assign", async () => {
  assert.equal((await get("master", ids.reqMaintenance)).status, 200)
  assert.equal((await get("other", ids.reqMaintenance)).status, 404)
  assert.equal((await setStatus("other", ids.reqMaintenance)).status, 404)
  assert.equal((await assign("master", ids.reqMaintenance, ids.other)).status, 403)
  assert.deepEqual(await listedIds("other"), [])
})

test("attachment of another department's request → 404, visible one → 200", async () => {
  const url = (id: string) => `/api/requests/${id}/attachments/${ids.attachment}`
  const params = { id: ids.reqContracts, attachmentId: ids.attachment }
  assert.equal((await call(routes.attachment, "head", url(ids.reqContracts), params)).status, 404)
  assert.equal((await call(routes.attachment, "master", url(ids.reqContracts), params)).status, 404)
  assert.equal((await call(routes.attachment, "officer", url(ids.reqContracts), params)).status, 200)
  assert.equal((await call(routes.attachment, "tenant", url(ids.reqContracts), params)).status, 200)
})

test("comment on an invisible request is refused", async () => {
  const response = await call(routes.comments, "head", `/api/requests/${ids.reqContracts}/comments`, { id: ids.reqContracts }, {
    method: "POST",
    body: JSON.stringify({ comment: "Проверка" }),
    headers: { "content-type": "application/json" },
  })
  assert.equal(response.status, 404)
})

test("ADMIN sees everything; with departments off an employee keeps the Stage 1 view", async () => {
  assert.deepEqual(await listedIds("admin"), [ids.reqMaintenance, ids.reqContracts, ids.reqNoDept].sort())
  process.env.UKETRO_FEATURE_DEPARTMENTS = "false"
  try {
    assert.equal((await get("other", ids.reqContracts)).status, 200)
  } finally {
    process.env.UKETRO_FEATURE_DEPARTMENTS = "true"
  }
})

import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"

// Сценарий приёмки 2 (ТЗ 3.1.4) на PostgreSQL маршрутами с настоящими сессиями: арендатор создаёт
// заявку с фото и документом, видит смену статусов и результат, оценивает работу; чужие заявка,
// вложение, оценка и отмена недоступны (404). Отдельно — отмена заявки с причиной.

process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), "uketro-itest-tenant-"))
process.env.UKETRO_FEATURE_HELPDESK = "true"
process.env.UKETRO_FEATURE_RATINGS = "true"
process.env.UKETRO_FEATURE_DEPARTMENTS = "true"
process.env.UKETRO_FEATURE_PAID_WORKS = "true"
process.env.APP_BASE_URL = "http://127.0.0.1:3000"

const prisma = new PrismaClient()
const tag = `tenant-${Date.now()}`
const ids: Record<string, string> = {}
const cookies: Record<string, string> = {}
const ORIGIN = "http://127.0.0.1:3000"
const USERS = ["admin", "master", "tenant", "stranger"] as const

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
)
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n")

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
let routes: Record<"create" | "get" | "upload" | "download" | "rating" | "cancel" | "premises", Handler>
let machine: typeof import("../../lib/requests/state-machine")

function call(handler: Handler, who: string, url: string, params: Record<string, string>, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set("cookie", cookies[who])
  headers.set("origin", ORIGIN)
  return handler(new Request(`${ORIGIN}${url}`, { ...init, headers }), { params: Promise.resolve(params) })
}

const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  body: JSON.stringify(body),
  headers: { "content-type": "application/json", ...headers },
})

function upload(who: string, id: string, name: string, type: string, bytes: Buffer) {
  const form = new FormData()
  form.set("file", new File([bytes], name, { type }))
  return call(routes.upload, who, `/api/requests/${id}/attachments`, { id }, { method: "POST", body: form })
}

const card = async (who: string, id: string) => {
  const response = await call(routes.get, who, `/api/requests/${id}`, { id })
  return { status: response.status, body: (await response.json()) as { request?: Record<string, unknown> & { history: Array<{ label: string; reason: string | null }>; permissions: { canCancel: boolean; canRate: boolean; canManagePaidWork: boolean } } } }
}

function createAs(who: string, subject: string) {
  return call(routes.create, who, "/api/requests", {}, json({
    premiseId: ids.premise,
    type: "electrical",
    priority: "medium",
    subject,
    description: "Не работает розетка у окна.",
  }))
}

async function createRequest(subject: string) {
  const response = await createAs("tenant", subject)
  assert.equal(response.status, 201)
  return ((await response.json()) as { request: { id: string } }).request.id
}

const actor = (key: string, role: string) => ({ id: ids[key], role, departmentId: key === "master" ? ids.dept : null })

before(async () => {
  const { createUserSession } = await import("../../lib/auth/session-service")
  ids.dept = (await prisma.department.create({ data: { name: `Эксплуатация ${tag}`, kind: "MAINTENANCE" } })).id
  const roles = { admin: "ADMIN", master: "EMPLOYEE", tenant: "TENANT", stranger: "TENANT" } as const
  for (const key of USERS) {
    const row = await prisma.user.create({
      data: {
        email: `${key}-${tag}@itest.local`,
        password: "x",
        firstName: key,
        lastName: "Тест",
        phone: "+70000000000",
        role: roles[key],
        departmentId: key === "master" ? ids.dept : null,
      },
    })
    ids[key] = row.id
    const session = await createUserSession({ userId: row.id, role: roles[key], sessionVersion: 1, ipAddress: null, userAgent: null })
    cookies[key] = `uketro_session=${session.cookieValue}`
  }
  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "Новосибирск, Красный проспект, 1", totalArea: 1, floors: 1 } })).id
  ids.premise = (
    await prisma.premise.create({
      data: { buildingId: ids.building, number: "12", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant },
    })
  ).id
  await prisma.contract.create({
    data: { contractNumber: `Д-${tag}`, premiseId: ids.premise, tenantId: ids.tenant, startDate: new Date(), monthlyRent: 0, status: "ACTIVE" },
  })

  routes = {
    create: (await import("../../app/api/requests/route")).POST as unknown as Handler,
    get: (await import("../../app/api/requests/[id]/route")).GET as unknown as Handler,
    upload: (await import("../../app/api/requests/[id]/attachments/route")).POST as unknown as Handler,
    download: (await import("../../app/api/requests/[id]/attachments/[attachmentId]/route")).GET as unknown as Handler,
    rating: (await import("../../app/api/requests/[id]/rating/route")).POST as unknown as Handler,
    cancel: (await import("../../app/api/requests/[id]/cancel/route")).POST as unknown as Handler,
    premises: (await import("../../app/api/helpdesk/premises/route")).GET as unknown as Handler,
  }
  machine = await import("../../lib/requests/state-machine")
})

after(async () => {
  const userIds = USERS.map((key) => ids[key])
  await prisma.request.deleteMany({ where: { premise: { buildingId: ids.building } } })
  await prisma.contract.deleteMany({ where: { premiseId: ids.premise } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.securityAuditEvent.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.department.delete({ where: { id: ids.dept } })
  await prisma.$disconnect()
})

test("сценарий 2: заявка с фото и документом → статусы и результат → оценка; чужому всё 404", async () => {
  const id = await createRequest(`Розетка ${tag}`)

  // Фото и документ; тип определяется по содержимому, подделка под PDF не принимается.
  const photo = await upload("tenant", id, "розетка.png", "image/png", PNG)
  assert.equal(photo.status, 201)
  assert.equal(((await photo.json()) as { attachment: { kind: string } }).attachment.kind, "image")
  const act = await upload("tenant", id, "акт осмотра.pdf", "application/pdf", PDF)
  assert.equal(act.status, 201)
  const document = ((await act.json()) as { attachment: { id: string; kind: string } }).attachment
  assert.equal(document.kind, "document")
  const fake = await upload("tenant", id, "письмо.pdf", "application/pdf", Buffer.from("<html><script>alert(1)</script></html>"))
  assert.equal(fake.status, 400)
  assert.equal((await upload("stranger", id, "чужое.png", "image/png", PNG)).status, 404)

  const downloadAs = (who: string) =>
    call(routes.download, who, `/api/requests/${id}/attachments/${document.id}`, { id, attachmentId: document.id })
  const own = await downloadAs("tenant")
  assert.equal(own.status, 200)
  assert.equal(own.headers.get("content-type"), "application/pdf")
  assert.equal((await downloadAs("stranger")).status, 404)

  // Пока заявка новая, арендатор может её отменить, но не оценить.
  let view = await card("tenant", id)
  assert.equal(view.body.request?.status, "new")
  assert.deepEqual(view.body.request?.permissions, { canCancel: true, canRate: false, canManagePaidWork: false })
  assert.equal(view.body.request?.paidWork, null, "состояние платных работ арендатору не отдаётся")
  assert.deepEqual((view.body.request?.attachments as Array<{ kind: string }>).map((item) => item.kind), ["image", "document"])

  // УК ведёт заявку по машине состояний; просмотр мастером в историю арендатора не попадает.
  await machine.transition(id, "assign", actor("admin", "ADMIN"), { assigneeId: ids.master })
  await machine.recordRequestEvent(id, actor("master", "EMPLOYEE"), "view")
  await machine.transition(id, "accept", actor("master", "EMPLOYEE"))
  view = await card("tenant", id)
  assert.equal(view.body.request?.status, "accepted")
  assert.equal(view.body.request?.permissions.canCancel, false)
  await machine.transition(id, "start", actor("master", "EMPLOYEE"))
  await machine.transition(id, "complete", actor("master", "EMPLOYEE"), {
    acceptance: "ACCEPTED",
    acceptedByName: "Петрова Е. В.",
    comment: "Заменили розетку и автомат",
  })

  view = await card("tenant", id)
  assert.equal(view.body.request?.status, "done")
  assert.deepEqual(view.body.request?.history.map((item) => item.label), [
    "Назначен исполнитель",
    "Исполнитель принял заявку",
    "Работы начаты",
    "Работы выполнены",
  ])
  const result = view.body.request?.result as { acceptanceLabel: string; acceptedByName: string; comment: string }
  assert.equal(result.acceptanceLabel, "Работу принял представитель на объекте")
  assert.equal(result.acceptedByName, "Петрова Е. В.")
  assert.equal(result.comment, "Заменили розетку и автомат")
  assert.deepEqual(view.body.request?.permissions, { canCancel: false, canRate: true, canManagePaidWork: false })

  // Администратор видит состояние платных работ и ссылку в раздел (ТЗ 3.4), арендатор — нет.
  const adminView = await card("admin", id)
  assert.equal(adminView.body.request?.permissions.canManagePaidWork, true)
  assert.deepEqual(adminView.body.request?.paidWork, { status: "NOT_REQUIRED", label: "По договору", awaitingDecision: false })

  // Чужой арендатор: ни карточки, ни оценки, ни отмены.
  assert.equal((await card("stranger", id)).status, 404)
  assert.equal((await call(routes.rating, "stranger", `/api/requests/${id}/rating`, { id }, json({ rating: 1, comment: "" }))).status, 404)
  assert.equal((await call(routes.cancel, "stranger", `/api/requests/${id}/cancel`, { id }, json({ reason: "Чужая заявка" }))).status, 404)
  // Мастер видит заявку, но оценить её может только автор.
  assert.equal((await call(routes.rating, "master", `/api/requests/${id}/rating`, { id }, json({ rating: 5, comment: "" }))).status, 403)

  const rated = await call(routes.rating, "tenant", `/api/requests/${id}/rating`, { id }, json({ rating: 5, comment: "Быстро и аккуратно" }))
  assert.equal(rated.status, 200)
  const ratedCard = ((await rated.json()) as { request: { rating: number; ratingComment: string; permissions: { canRate: boolean } } }).request
  assert.equal(ratedCard.rating, 5)
  assert.equal(ratedCard.ratingComment, "Быстро и аккуратно")
  assert.equal(ratedCard.permissions.canRate, false)
  assert.equal((await call(routes.rating, "tenant", `/api/requests/${id}/rating`, { id }, json({ rating: 1, comment: "" }))).status, 409)
  const stored = await prisma.request.findUniqueOrThrow({ where: { id } })
  assert.equal(stored.rating, 5)
  assert.equal(stored.ratingTokenHash, null)
})

test("отмена: арендатор отменяет новую заявку с причиной, повтор с тем же ключом не пишет второе событие", async () => {
  const id = await createRequest(`Шумит вентиляция ${tag}`)
  const cancel = (who: string, reason: string, key?: string) =>
    call(routes.cancel, who, `/api/requests/${id}/cancel`, { id }, json({ reason }, key ? { "idempotency-key": key } : {}))

  const short = await cancel("tenant", "-")
  assert.equal(short.status, 400)
  assert.equal(((await short.json()) as { code: string }).code, "VALIDATION_ERROR")
  const garbled = await call(routes.cancel, "tenant", `/api/requests/${id}/cancel`, { id }, { method: "POST", body: "отменить" })
  assert.equal(garbled.status, 400)
  assert.equal((await cancel("master", "Не моя заявка")).status, 404)

  const first = await cancel("tenant", "Проблема решилась сама", "cancel-1")
  assert.equal(first.status, 200)
  const body = (await first.json()) as { request: { status: string; history: Array<{ label: string; reason: string | null }>; permissions: { canCancel: boolean } } }
  assert.equal(body.request.status, "cancelled")
  assert.deepEqual(body.request.history.at(-1), { ...body.request.history.at(-1), label: "Заявка отменена", reason: "Проблема решилась сама" })
  assert.equal(body.request.permissions.canCancel, false)

  const again = await cancel("tenant", "Проблема решилась сама", "cancel-1")
  assert.equal(again.status, 200)
  assert.equal(((await again.json()) as { replayed: boolean }).replayed, true)
  assert.equal(await prisma.requestEvent.count({ where: { requestId: id, action: "cancel" } }), 1)
  assert.equal((await cancel("tenant", "Ещё раз", "cancel-2")).status, 409)

  const audit = await prisma.auditLog.findFirst({ where: { entityId: id, action: "request.cancel" } })
  assert.equal(audit?.actorId, ids.tenant)
})

test("чужие объекты: в форме заявки только свои помещения, заявку на чужое помещение создать нельзя", async () => {
  const premisesOf = async (who: string) => {
    const response = await call(routes.premises, who, "/api/helpdesk/premises", {})
    assert.equal(response.status, 200)
    return ((await response.json()) as { premises: Array<{ id: string }> }).premises.map((premise) => premise.id)
  }
  assert.ok((await premisesOf("tenant")).includes(ids.premise))
  assert.equal((await premisesOf("stranger")).includes(ids.premise), false)

  const subject = `Чужое помещение ${tag}`
  assert.equal((await createAs("stranger", subject)).status, 403)
  assert.equal(await prisma.request.count({ where: { subject } }), 0)
})

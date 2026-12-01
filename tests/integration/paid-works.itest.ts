import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"

// Платные работы ТЗ 3.4 на PostgreSQL (сценарий 6): решение по платным работам, возврат заявки
// исполнителю через машину состояний, проверки переходов, документы в общем хранилище файлов.

process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), "uketro-itest-paid-"))
process.env.UKETRO_FEATURE_PAID_WORKS = "true"
process.env.UKETRO_FEATURE_DEPARTMENTS = "true"
process.env.APP_BASE_URL = "http://127.0.0.1:3000"

const prisma = new PrismaClient()
const tag = `paid-${Date.now()}`
const ids: Record<string, string> = {}
const ORIGIN = "http://127.0.0.1:3000"
const pdf = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n")

type Handlers = ReturnType<typeof import("../../lib/paid-works/route").createPaidWorkHandlers>
let handlers: Handlers
// Договорной отдел другого подразделения: видит маршрут платных работ, но не чужие заявки вне него.
let handlersB: Handlers
let productionDeps: typeof import("../../lib/paid-works/production").paidWorkProductionDeps
let machine: typeof import("../../lib/requests/state-machine")
let filesRoute: typeof import("../../lib/files/files-route")

const actor = (key: string, role: string) => ({ id: ids[key], role, departmentId: ids.dept })
const params = (requestId: string) => ({ params: Promise.resolve({ requestId }) })
const patch = (requestId: string, body: unknown, api: Handlers = handlers) =>
  api.PATCH(
    new Request(`${ORIGIN}/api/paid-works/${requestId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify(body),
    }),
    params(requestId),
  )
const upload = (requestId: string, kind: string, key?: string, api: Handlers = handlers) => {
  const form = new FormData()
  form.set("kind", kind)
  form.set("file", new File([pdf], "Счёт 7.pdf", { type: "application/pdf" }))
  return api.POST_DOCUMENT(
    new Request(`${ORIGIN}/api/paid-works/${requestId}/documents`, {
      method: "POST",
      headers: { origin: ORIGIN, ...(key ? { "idempotency-key": key } : {}) },
      body: form,
    }),
    params(requestId),
  )
}

async function newRequest(over: Record<string, unknown> = {}) {
  const row = await prisma.request.create({
    data: {
      premiseId: ids.premise,
      authorId: ids.tenant,
      assignedToId: ids.master,
      type: "electrical",
      priority: "MEDIUM",
      status: "ACCEPTED",
      subject: `Замена щита ${tag}`,
      description: "—",
      slaDeadline: new Date(Date.now() + 86_400_000),
      departmentId: ids.dept,
      ...over,
    },
  })
  return row.id
}

before(async () => {
  const route = await import("../../lib/paid-works/route")
  const production = await import("../../lib/paid-works/production")
  productionDeps = production.paidWorkProductionDeps
  machine = await import("../../lib/requests/state-machine")
  filesRoute = await import("../../lib/files/files-route")
  ids.dept = (await prisma.department.create({ data: { name: `Эксплуатация ${tag}`, kind: "MAINTENANCE" } })).id
  ids.deptB = (await prisma.department.create({ data: { name: `Договорной ${tag}`, kind: "CONTRACTS" } })).id
  for (const [key, role, departmentId] of [
    ["admin", "ADMIN", null],
    ["head", "DEPT_HEAD", ids.dept],
    ["officer", "CONTRACT_OFFICER", ids.dept],
    ["officerB", "CONTRACT_OFFICER", ids.deptB],
    ["master", "EMPLOYEE", ids.dept],
    ["tenant", "TENANT", null],
  ] as const) {
    ids[key] = (
      await prisma.user.create({
        data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role, departmentId },
      })
    ).id
  }
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: ids.head } })
  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })).id
  ids.premise = (
    await prisma.premise.create({
      data: { buildingId: ids.building, number: "7", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant },
    })
  ).id
  handlers = route.createPaidWorkHandlers({
    ...productionDeps,
    env: process.env,
    requireSameOrigin() {},
    requireUser: async () => ({ id: ids.officer, role: "CONTRACT_OFFICER", departmentId: ids.dept }),
  })
  handlersB = route.createPaidWorkHandlers({
    ...productionDeps,
    env: process.env,
    requireSameOrigin() {},
    requireUser: async () => ({ id: ids.officerB, role: "CONTRACT_OFFICER", departmentId: ids.deptB }),
  })
})

after(async () => {
  const userIds = ["admin", "head", "officer", "officerB", "master", "tenant"].map((key) => ids[key])
  await prisma.request.deleteMany({ where: { authorId: ids.tenant } })
  await prisma.storedFile.deleteMany({ where: { uploadedById: { in: userIds } } })
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: null } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.department.deleteMany({ where: { id: { in: [ids.dept, ids.deptB] } } })
  await prisma.$disconnect()
})

test("сценарий 6: запрос мастера → решение, счёт и оплата → заявка снова у мастера", async () => {
  const id = await newRequest()
  await machine.transition(id, "submit_for_approval", actor("master", "EMPLOYEE"), { comment: "Щит выработал ресурс, замена платная" })

  const queue = await (await handlers.GET(new Request(`${ORIGIN}/api/paid-works`))).json()
  const item = queue.items.find((entry: { requestId: string }) => entry.requestId === id)
  assert.equal(item?.awaitingDecision, true)

  assert.equal((await patch(id, { action: "require", basis: "Договор № 12, электрика: замена щита не входит в обслуживание" })).status, 200)
  // До решения заявку нельзя вернуть исполнителю в обход раздела «Платные работы».
  await assert.rejects(
    machine.transition(id, "approve", actor("officer", "CONTRACT_OFFICER")),
    (error: { status: number; code: string }) => error.status === 409 && error.code === "PAID_WORK_UNDECIDED",
  )
  assert.equal((await patch(id, { action: "approve", amount: "48 000", conditions: "Отключение света в субботу" })).status, 200)

  const uploaded = await upload(id, "INVOICE", "invoice-1")
  assert.equal(uploaded.status, 201)
  const document = await prisma.paidWorkDocument.findFirstOrThrow({ where: { approval: { requestId: id } }, include: { file: true } })
  assert.equal(document.kind, "INVOICE")
  assert.equal(document.file.ownerKind, "paidWork")
  assert.equal(document.file.ownerId, document.approvalId)
  assert.equal(document.file.mime, "application/pdf")

  // Счёт скачивают договорной отдел и администратор; мастеру и арендатору файла нет.
  const download = (key: string, role: string) =>
    filesRoute
      .createFileHandlers({ loadActor: async () => ({ id: ids[key], role: role as never, departmentId: ids.dept }) })
      .GET(new Request(`${ORIGIN}/api/files/${document.fileId}`), { params: Promise.resolve({ id: document.fileId }) })
  assert.equal((await download("officer", "CONTRACT_OFFICER")).status, 200)
  assert.equal((await download("admin", "ADMIN")).status, 200)
  assert.equal((await download("head", "DEPT_HEAD")).status, 404)
  assert.equal((await download("master", "EMPLOYEE")).status, 404)
  assert.equal((await download("tenant", "TENANT")).status, 404)

  const paid = await patch(id, { action: "record_payment", paidAt: new Date().toISOString(), paidAmount: "48000" })
  const body = await paid.json()
  assert.equal(body.paidWork.status, "APPROVED_PAID")
  assert.deepEqual(body.request, { status: "ACCEPTED", assignedToId: ids.master, replayed: false })

  const events = await prisma.requestEvent.findMany({ where: { requestId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })
  assert.deepEqual(
    events.map((event) => event.action),
    [
      "submit_for_approval",
      "paid_work.require",
      "paid_work.approve",
      "paid_work.document",
      "paid_work.record_payment",
      "approve",
    ],
  )
  const approve = events.at(-1)!
  const payment = await prisma.paidWorkEvent.findFirstOrThrow({ where: { type: "PAYMENT_RECORDED", approval: { requestId: id } } })
  assert.equal(approve.idempotencyKey, `paid-work:${payment.id}:approve`)
  // В истории заявки нет сумм: её видит исполнитель (ТЗ 3.4.3).
  assert.doesNotMatch(JSON.stringify(events.map((event) => event.payload)), /48 ?000/)
  // Журнал: каждое действие платных работ и переход заявки; суммы — только в журнале.
  const audit = await prisma.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } })
  assert.ok(audit.some((row) => row.action === "paid_work.record_payment" && JSON.stringify(row.after).includes("48000.00")))
  assert.ok(audit.some((row) => row.action === "request.approve"))

  // Мастер продолжает работу.
  const started = await machine.transition(id, "start", actor("master", "EMPLOYEE"))
  assert.equal(started.request.status, "IN_PROGRESS")
})

test("отказ возвращает заявку мастеру с причиной; повтор того же решения второго перехода не делает", async () => {
  const id = await newRequest()
  await machine.transition(id, "submit_for_approval", actor("master", "EMPLOYEE"), { comment: "Покраска фасада" })
  const body = await (await patch(id, { action: "decline", reason: "Фасад в зоне арендодателя, работы не согласованы" })).json()
  assert.equal(body.paidWork.status, "DECLINED")
  assert.equal(body.request.status, "ACCEPTED")
  const declined = await prisma.requestEvent.findFirstOrThrow({ where: { requestId: id, action: "decline_approval" } })
  assert.equal((declined.payload as { reason?: string }).reason, "Фасад в зоне арендодателя, работы не согласованы")

  const decision = await prisma.paidWorkEvent.findFirstOrThrow({ where: { type: "DECLINED", approval: { requestId: id } } })
  const officer = { id: ids.officer, role: "CONTRACT_OFFICER", departmentId: ids.dept }
  const again = await productionDeps.onDecision(id, "decline_approval", officer, {
    decisionId: decision.id,
    reason: "повтор",
    meta: { ip: null, userAgent: null },
  })
  assert.equal(again, null)
  assert.equal(await prisma.requestEvent.count({ where: { requestId: id, action: "decline_approval" } }), 1)
})

test("внешняя заявка на открытом маршруте не начинается; повтор загрузки с тем же ключом не создаёт дубль", async () => {
  const id = await newRequest({
    premiseId: null,
    externalAddress: "Новосибирск, Станционная, 1",
    paidWorkStatus: "PENDING",
    paidWork: { create: { basis: "Внешняя услуга по обращению" } },
  })
  await assert.rejects(
    machine.transition(id, "start", actor("master", "EMPLOYEE")),
    (error: { status: number; code: string }) => error.status === 409 && error.code === "PAID_WORK_NOT_APPROVED",
  )
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id } })).status, "ACCEPTED")

  assert.equal((await upload(id, "PROPOSAL", "proposal-1")).status, 201)
  assert.equal((await upload(id, "PROPOSAL", "proposal-1")).status, 200)
  assert.equal(await prisma.paidWorkDocument.count({ where: { approval: { requestId: id } } }), 1)
  assert.equal(await prisma.storedFile.count({ where: { uploadedById: ids.officer, idempotencyKey: "proposal-1" } }), 1)

  // После разрешения до оплаты переход к выполнению разрешён; заявка не на согласовании — переход не нужен.
  await patch(id, { action: "approve", amount: 15000 })
  const permitted = await (await patch(id, { action: "permit_before_payment", reason: "Гарантийное письмо заказчика" })).json()
  assert.equal(permitted.request, null)
  assert.equal((await machine.transition(id, "start", actor("master", "EMPLOYEE"))).request.status, "IN_PROGRESS")
})


test("договорной отдел любого подразделения открывает любую заявку и ставит признак; запросы мастера видны всем договорным", async () => {
  const id = await newRequest({ status: "NEW", assignedToId: null })
  const read = async (api: Handlers) => api.GET_ONE(new Request(`${ORIGIN}/api/paid-works/${id}`), params(id))
  const { requestAccessWhere } = await import("../../lib/access/requests")
  const officerB = { id: ids.officerB, role: "CONTRACT_OFFICER", departmentId: ids.deptB }

  // Заявка вне маршрута открывается по номеру любому договорному отделу, ссылка на карточку — только если её откроет этот сотрудник.
  const first = await read(handlersB)
  assert.equal(first.status, 200)
  const cardVisible = (await prisma.request.count({ where: { AND: [{ id }, await requestAccessWhere(officerB)] } })) === 1
  assert.equal((await first.json()).paidWork.canOpenRequest, cardVisible)

  // Договорной отдел другого подразделения ставит признак: заявка входит в маршрут и видна всем договорным.
  assert.equal((await patch(id, { action: "require", basis: "Договор № 7, замена щита" }, handlersB)).status, 200)
  assert.equal(await prisma.paidWorkApproval.count({ where: { requestId: id } }), 1)
  const own = await (await read(handlers)).json()
  assert.equal(own.paidWork.canOpenRequest, true)
  const queue = await (await handlersB.GET(new Request(`${ORIGIN}/api/paid-works`))).json()
  assert.ok(queue.items.some((item: { requestId: string }) => item.requestId === id))

  // Оплаченные работы не пропадают: они в отдельной выдаче «Оплаченные».
  const everything = await (await handlersB.GET(new Request(`${ORIGIN}/api/paid-works?include=paid`))).json()
  assert.ok(everything.items.some((item: { requestId: string }) => item.requestId === id))
  // Запрос мастера виден договорному отделу любого подразделения, карточка тоже.
  const asked = await newRequest()
  await machine.transition(asked, "submit_for_approval", actor("master", "EMPLOYEE"), { comment: "Нужна замена кабеля" })
  const askedRow = await (await handlersB.GET_ONE(new Request(`${ORIGIN}/api/paid-works/${asked}`), params(asked))).json()
  assert.equal(askedRow.paidWork.awaitingDecision, true)
  assert.equal(askedRow.paidWork.canOpenRequest, true)
})

test("«Требует согласования» не ставится на завершённой, отклонённой и отменённой заявке", async () => {
  for (const status of ["DONE", "REJECTED", "CANCELLED"] as const) {
    const id = await newRequest({ status })
    const response = await patch(id, { action: "require", basis: "Договор № 7" })
    assert.equal(response.status, 409, status)
    assert.equal(((await response.json()) as { code: string }).code, "INVALID_TRANSITION", status)
    assert.equal((await prisma.request.findUniqueOrThrow({ where: { id } })).paidWorkStatus, "NOT_REQUIRED", status)
  }
})

test("два одновременных ответа на запрос мастера записывают одно решение", async () => {
  const id = await newRequest({ status: "ON_APPROVAL" })
  const meta = { ip: null, userAgent: null }
  const answer = (comment: string) =>
    productionDeps.applyChange(
      id,
      "NOT_REQUIRED",
      {},
      { type: "INCLUDED", actorId: ids.officer, fromStatus: null, toStatus: null, comment },
      { action: "include", actorId: ids.officer, reason: null, meta },
      null,
    )
  const results = await Promise.all([answer("Входит в договор № 7"), answer("Входит в договор № 7")])
  assert.equal(results.filter(Boolean).length, 1)
  assert.equal(await prisma.paidWorkEvent.count({ where: { approval: { requestId: id }, type: "INCLUDED" } }), 1)
  assert.equal(await prisma.requestEvent.count({ where: { requestId: id, action: "paid_work.include" } }), 1)
  assert.equal(await prisma.auditLog.count({ where: { entityId: id, action: "paid_work.include" } }), 1)

  // Решение, прочитанное до чужого решения (версия согласования устарела), не записывается.
  const stale = await productionDeps.applyChange(
    id,
    "NOT_REQUIRED",
    {},
    { type: "COMMENT", actorId: ids.officer, fromStatus: null, toStatus: null, comment: "поздно" },
    { action: "comment", actorId: ids.officer, reason: null, meta },
    new Date(0),
  )
  assert.equal(stale, null)

  // Согласование уже есть (оплачено раньше), новый запрос мастера: ответ полей не меняет, но версия
  // согласования сдвигается, и второй одновременный ответ с той же версией не записывается.
  const paid = await newRequest({
    status: "ON_APPROVAL",
    paidWorkStatus: "APPROVED_PAID",
    paidWork: { create: { basis: "Покраска", amount: "1000", paidAmount: "1000", paidAt: new Date() } },
  })
  const version = (await prisma.paidWorkApproval.findUniqueOrThrow({ where: { requestId: paid } })).updatedAt
  const again = () =>
    productionDeps.applyChange(
      paid,
      "APPROVED_PAID",
      {},
      { type: "INCLUDED", actorId: ids.officer, fromStatus: null, toStatus: null, comment: "Входит в договор № 7" },
      { action: "include", actorId: ids.officer, reason: null, meta },
      version,
    )
  assert.equal((await Promise.all([again(), again()])).filter(Boolean).length, 1)
  assert.equal(await prisma.paidWorkEvent.count({ where: { approval: { requestId: paid }, type: "INCLUDED" } }), 1)
  assert.equal(await prisma.requestEvent.count({ where: { requestId: paid, action: "paid_work.include" } }), 1)
})

test("«входит в договор» после прежнего отказа снимает отказ и возвращает заявку мастеру", async () => {
  const id = await newRequest({
    status: "ON_APPROVAL",
    paidWorkStatus: "DECLINED",
    paidWork: { create: { basis: "Покраска", declineReason: "Работы не согласованы" } },
  })
  const body = await (await patch(id, { action: "include", comment: "Покраска входит в договор № 7" })).json()
  assert.equal(body.paidWork.status, "NOT_REQUIRED")
  assert.equal(body.paidWork.declineReason, null)
  assert.equal(body.request.status, "ACCEPTED")
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id } })).paidWorkStatus, "NOT_REQUIRED")
})

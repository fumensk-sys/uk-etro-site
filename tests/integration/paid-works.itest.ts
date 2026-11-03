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

let handlers: ReturnType<typeof import("../../lib/paid-works/route").createPaidWorkHandlers>
let productionDeps: typeof import("../../lib/paid-works/production").paidWorkProductionDeps
let machine: typeof import("../../lib/requests/state-machine")
let filesRoute: typeof import("../../lib/files/files-route")

const actor = (key: string, role: string) => ({ id: ids[key], role, departmentId: ids.dept })
const params = (requestId: string) => ({ params: Promise.resolve({ requestId }) })
const patch = (requestId: string, body: unknown) =>
  handlers.PATCH(
    new Request(`${ORIGIN}/api/paid-works/${requestId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify(body),
    }),
    params(requestId),
  )
const upload = (requestId: string, kind: string, key?: string) => {
  const form = new FormData()
  form.set("kind", kind)
  form.set("file", new File([pdf], "Счёт 7.pdf", { type: "application/pdf" }))
  return handlers.POST_DOCUMENT(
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
  for (const [key, role] of [["head", "DEPT_HEAD"], ["officer", "CONTRACT_OFFICER"], ["master", "EMPLOYEE"], ["tenant", "TENANT"]] as const) {
    ids[key] = (
      await prisma.user.create({
        data: {
          email: `${key}-${tag}@itest.local`,
          password: "x",
          firstName: key,
          lastName: "Т",
          phone: "+70000000000",
          role,
          departmentId: role === "TENANT" ? null : ids.dept,
        },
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
})

after(async () => {
  const userIds = ["head", "officer", "master", "tenant"].map((key) => ids[key])
  await prisma.request.deleteMany({ where: { authorId: ids.tenant } })
  await prisma.storedFile.deleteMany({ where: { uploadedById: { in: userIds } } })
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: null } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.department.delete({ where: { id: ids.dept } })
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

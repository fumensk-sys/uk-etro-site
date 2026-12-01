import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import type { DomainEvent } from "../../lib/events/publish"
import { recordRequestEvent, registerTransitionGuard, transition } from "../../lib/requests/state-machine"

process.env.UKETRO_FEATURE_HELPDESK = "true"
process.env.UKETRO_FEATURE_DEPARTMENTS = "true"
process.env.APP_BASE_URL = "http://127.0.0.1:3000"

const prisma = new PrismaClient()
const tag = `sm-${Date.now()}`
const ids: Record<string, string> = {}
const published: DomainEvent[] = []
const deps = { db: prisma, publish: async (event: DomainEvent) => void published.push(event) }
const actor = (key: string, role: string, departmentId: string | null = null) => ({ id: ids[key], role, departmentId })

async function newRequest(over: Record<string, unknown> = {}) {
  const row = await prisma.request.create({
    data: {
      premiseId: ids.premise,
      authorId: ids.tenant,
      type: "other",
      priority: "MEDIUM",
      status: "NEW",
      subject: "Машина состояний",
      description: "—",
      slaDeadline: new Date(Date.now() + 86_400_000),
      departmentId: ids.dept,
      ...over,
    },
  })
  return row.id
}

before(async () => {
  ids.dept = (await prisma.department.create({ data: { name: `Отдел ${tag}`, kind: "MAINTENANCE" } })).id
  for (const [key, role] of [["admin", "ADMIN"], ["head", "DEPT_HEAD"], ["officer", "CONTRACT_OFFICER"], ["master", "EMPLOYEE"], ["other", "EMPLOYEE"], ["tenant", "TENANT"]] as const) {
    ids[key] = (
      await prisma.user.create({
        data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role, departmentId: role === "TENANT" ? null : ids.dept },
      })
    ).id
  }
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: ids.head } })
  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })).id
  ids.premise = (await prisma.premise.create({ data: { buildingId: ids.building, number: "1", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant } })).id
})

after(async () => {
  const userIds = ["admin", "head", "officer", "master", "other", "tenant"].map((key) => ids[key])
  await prisma.request.deleteMany({ where: { premise: { buildingId: ids.building } } })
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: null } })
  await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.department.delete({ where: { id: ids.dept } })
  await prisma.$disconnect()
})

test("full cycle writes status, RequestEvent and AuditLog together and publishes after commit", async () => {
  const id = await newRequest()
  await transition(id, "assign", actor("head", "DEPT_HEAD", ids.dept), { assigneeId: ids.master }, {}, deps)
  await transition(id, "accept", actor("master", "EMPLOYEE", ids.dept), {}, {}, deps)
  await transition(id, "start", actor("master", "EMPLOYEE", ids.dept), {}, {}, deps)
  const done = await transition(id, "complete", actor("master", "EMPLOYEE", ids.dept), { acceptance: "REFUSED", acceptanceReason: "Арендатор отказался подписывать" }, {}, deps)
  assert.equal(done.request.status, "DONE")
  const row = await prisma.request.findUniqueOrThrow({ where: { id } })
  assert.equal(row.status, "DONE")
  assert.ok(row.completedAt)
  const events = await prisma.requestEvent.findMany({ where: { requestId: id }, orderBy: { createdAt: "asc" } })
  assert.deepEqual(events.map((event) => [event.action, event.fromStatus, event.toStatus]), [
    ["assign", "NEW", "ASSIGNED"],
    ["accept", "ASSIGNED", "ACCEPTED"],
    ["start", "ACCEPTED", "IN_PROGRESS"],
    ["complete", "IN_PROGRESS", "DONE"],
  ])
  assert.equal(await prisma.auditLog.count({ where: { entity: "Request", entityId: id } }), 4)
  const completed = published.find((event) => event.requestId === id && event.type === "request.completed")
  assert.equal(completed?.acceptance, "REFUSED")
  assert.equal(completed?.departmentId, ids.dept)
})

// Очередь платных работ даёт договорному отделу видимость чужих заявок, но не отказ (контракт 1.5, раздел 4).
test("CONTRACT_OFFICER sees a foreign request from the paid-work queue but cannot reject it", async () => {
  const foreign = (await prisma.department.create({ data: { name: `Чужой ${tag}`, kind: "MAINTENANCE" } })).id
  const queued = await newRequest({ departmentId: foreign, paidWorkStatus: "PENDING" })
  const unrouted = await newRequest({ departmentId: null, paidWorkStatus: "PENDING" })
  const own = await newRequest({ paidWorkStatus: "PENDING" })
  const officer = actor("officer", "CONTRACT_OFFICER", ids.dept)
  const reject = (id: string) => transition(id, "reject", officer, { reason: "Не по договору" }, {}, deps)
  try {
    await assert.rejects(reject(queued), (error: { status: number }) => error.status === 404, "module off: invisible as before")
    process.env.UKETRO_FEATURE_PAID_WORKS = "true"
    for (const id of [queued, unrouted]) {
      await assert.rejects(reject(id), (error: { status: number; code: string }) => error.status === 403 && error.code === "TRANSITION_FORBIDDEN")
      assert.equal((await prisma.request.findUniqueOrThrow({ where: { id } })).status, "NEW")
      assert.equal(await prisma.requestEvent.count({ where: { requestId: id } }), 0)
    }
    assert.equal((await reject(own)).request.status, "REJECTED")
  } finally {
    delete process.env.UKETRO_FEATURE_PAID_WORKS
    await prisma.request.deleteMany({ where: { id: queued } })
    await prisma.department.delete({ where: { id: foreign } })
  }
})

test("same idempotency key returns the previous result without a second event", async () => {
  const id = await newRequest()
  const first = await transition(id, "assign", actor("admin", "ADMIN"), { assigneeId: ids.master }, { idempotencyKey: "k-1" }, deps)
  const second = await transition(id, "assign", actor("admin", "ADMIN"), { assigneeId: ids.other }, { idempotencyKey: "k-1" }, deps)
  assert.equal(first.replayed, false)
  assert.equal(second.replayed, true)
  assert.equal(second.event.id, first.event.id)
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id } })).assignedToId, ids.master)
  assert.equal(await prisma.requestEvent.count({ where: { requestId: id } }), 1)
})

test("a key replay on a request the actor cannot see is 404, not the previous result", async () => {
  // Без подразделения и чужой категории (клининг): руководителю эксплуатации заявка не видна.
  const id = await newRequest({ departmentId: null, type: "CLEANING" })
  const first = await transition(id, "assign", actor("admin", "ADMIN"), { assigneeId: ids.master }, { idempotencyKey: "k-vis" }, deps)
  assert.equal(first.replayed, false)
  await assert.rejects(
    // Договорной отдел чужую (без его подразделения) заявку не видит; руководитель видел бы её через исполнителя из своего подразделения.
    transition(id, "assign", actor("officer", "CONTRACT_OFFICER", ids.dept), { assigneeId: ids.other }, { idempotencyKey: "k-vis" }, deps),
    (error: { status: number }) => error.status === 404,
  )
  const again = await transition(id, "assign", actor("admin", "ADMIN"), { assigneeId: ids.other }, { idempotencyKey: "k-vis" }, deps)
  assert.equal(again.replayed, true)
  assert.equal(await prisma.requestEvent.count({ where: { requestId: id } }), 1)
})

test("a concurrent change between read and write is 409 STATE_CONFLICT and nothing is written", async () => {
  const id = await newRequest({ status: "ASSIGNED", assignedToId: ids.master })
  const unregister = registerTransitionGuard("accept", async ({ requestId }) => {
    await prisma.request.update({ where: { id: requestId }, data: { status: "CANCELLED" } })
  })
  try {
    await assert.rejects(transition(id, "accept", actor("master", "EMPLOYEE", ids.dept), {}, {}, deps), (error: { code: string }) => error.code === "STATE_CONFLICT")
  } finally {
    unregister()
  }
  assert.equal(await prisma.requestEvent.count({ where: { requestId: id } }), 0)
  assert.equal(await prisma.auditLog.count({ where: { entityId: id } }), 0)
})

test("a module guard refusal rolls the transition back", async () => {
  const id = await newRequest({ status: "IN_PROGRESS", assignedToId: ids.master })
  const unregister = registerTransitionGuard("complete", () => {
    throw Object.assign(new Error("Нужны фото «после»"), { code: "PHOTOS_REQUIRED" })
  })
  try {
    await assert.rejects(transition(id, "complete", actor("master", "EMPLOYEE", ids.dept), { acceptance: "ACCEPTED", acceptedByName: "Иван" }, {}, deps), /фото/)
  } finally {
    unregister()
  }
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id } })).status, "IN_PROGRESS")
  assert.equal(await prisma.requestEvent.count({ where: { requestId: id } }), 0)
})

test("approval: reassigning during ON_APPROVAL keeps it, approval then needs a new accept", async () => {
  const id = await newRequest({ status: "IN_PROGRESS", assignedToId: ids.master })
  await transition(id, "submit_for_approval", actor("master", "EMPLOYEE", ids.dept), {}, {}, deps)
  const re = await transition(id, "assign", actor("head", "DEPT_HEAD", ids.dept), { assigneeId: ids.other }, {}, deps)
  assert.equal(re.request.status, "ON_APPROVAL")
  const approved = await transition(id, "approve", actor("officer", "CONTRACT_OFFICER", null), {}, {}, deps)
  assert.equal(approved.request.status, "ASSIGNED")
})

test("invisible request is 404; assignee must be active staff", async () => {
  const id = await newRequest({ departmentId: null, type: "CLEANING" })
  await assert.rejects(transition(id, "assign", actor("head", "DEPT_HEAD", ids.dept), { assigneeId: ids.master }, {}, deps), (error: { status: number }) => error.status === 404)
  await assert.rejects(transition(id, "assign", actor("admin", "ADMIN"), { assigneeId: ids.tenant }, {}, deps), (error: { code: string }) => error.code === "VALIDATION_ERROR")
})

test("view is recorded once per assignee per assignment", async () => {
  const id = await newRequest()
  await transition(id, "assign", actor("admin", "ADMIN"), { assigneeId: ids.master }, {}, deps)
  const master = actor("master", "EMPLOYEE", ids.dept)
  await recordRequestEvent(id, master, "view", {}, deps)
  await recordRequestEvent(id, master, "view", {}, deps)
  await recordRequestEvent(id, actor("head", "DEPT_HEAD", ids.dept), "view", {}, deps)
  assert.equal(await prisma.requestEvent.count({ where: { requestId: id, action: "view" } }), 1)
  await transition(id, "assign", actor("admin", "ADMIN"), { assigneeId: ids.other }, {}, deps)
  await transition(id, "assign", actor("admin", "ADMIN"), { assigneeId: ids.master }, {}, deps)
  await recordRequestEvent(id, master, "view", {}, deps)
  assert.equal(await prisma.requestEvent.count({ where: { requestId: id, action: "view" } }), 2)
  await assert.rejects(recordRequestEvent(id, master, "complete"), /transition/)
})

test("legacy status route writes legacy_status with the journal and refuses ON_APPROVAL", async () => {
  const { createUserSession } = await import("../../lib/auth/session-service")
  const session = await createUserSession({ userId: ids.admin, role: "ADMIN", sessionVersion: 1, ipAddress: null, userAgent: null })
  const { PATCH } = await import("../../app/api/requests/[id]/status/route")
  const call = (id: string) =>
    PATCH(
      new Request(`http://127.0.0.1:3000/api/requests/${id}/status`, {
        method: "PATCH",
        headers: { cookie: `uketro_session=${session.cookieValue}`, origin: "http://127.0.0.1:3000", "content-type": "application/json" },
        body: JSON.stringify({ status: "in_progress" }),
      }),
      { params: Promise.resolve({ id }) },
    )
  const id = await newRequest()
  assert.equal((await call(id)).status, 200)
  const event = await prisma.requestEvent.findFirstOrThrow({ where: { requestId: id } })
  assert.deepEqual([event.action, event.fromStatus, event.toStatus], ["legacy_status", "NEW", "IN_PROGRESS"])
  assert.equal(await prisma.auditLog.count({ where: { entityId: id, action: "request.legacyStatus" } }), 1)

  const onApproval = await newRequest({ status: "ON_APPROVAL", assignedToId: ids.master })
  const refused = await call(onApproval)
  assert.equal(refused.status, 409)
  assert.equal((await refused.json()).code, "INVALID_TRANSITION")
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: onApproval } })).status, "ON_APPROVAL")
})

test("legacy status route does not bypass the state machine: reopen, employee cabinet, paid works", async () => {
  const { createUserSession } = await import("../../lib/auth/session-service")
  const { PATCH } = await import("../../app/api/requests/[id]/status/route")
  const cookies: Record<string, string> = {}
  for (const [key, role] of [["admin", "ADMIN"], ["head", "DEPT_HEAD"], ["master", "EMPLOYEE"]] as const) {
    const session = await createUserSession({ userId: ids[key], role, sessionVersion: 1, ipAddress: null, userAgent: null })
    cookies[key] = session.cookieValue
  }
  const call = async (who: string, id: string, status: string) => {
    const response = await PATCH(
      new Request(`http://127.0.0.1:3000/api/requests/${id}/status`, {
        method: "PATCH",
        headers: { cookie: `uketro_session=${cookies[who]}`, origin: "http://127.0.0.1:3000", "content-type": "application/json" },
        body: JSON.stringify({ status }),
      }),
      { params: Promise.resolve({ id }) },
    )
    const body = (await response.json()) as { code?: string }
    return `${response.status} ${body.code ?? ""}`.trim()
  }
  const statusOf = async (id: string) => (await prisma.request.findUniqueOrThrow({ where: { id } })).status

  // Отменённую или отклонённую заявку возвращает только ADMIN, как reopen.
  const rejected = await newRequest({ status: "REJECTED", assignedToId: ids.master })
  assert.equal(await call("head", rejected, "new"), "403 TRANSITION_FORBIDDEN")
  assert.equal(await call("master", rejected, "in_progress"), "403 TRANSITION_FORBIDDEN")
  assert.equal(await statusOf(rejected), "REJECTED")
  assert.equal(await call("admin", rejected, "new"), "200")

  // С кабинетом сотрудника исполнитель завершает заявку там, с фото и данными приёмки (ТЗ 3.2.4–3.2.5).
  process.env.UKETRO_FEATURE_EMPLOYEE_CABINET = "true"
  try {
    const working = await newRequest({ status: "IN_PROGRESS", assignedToId: ids.master })
    assert.equal(await call("master", working, "done"), "403 TRANSITION_FORBIDDEN")
    assert.equal(await call("master", working, "clarification"), "403 TRANSITION_FORBIDDEN")
    assert.equal(await call("head", working, "done"), "403 TRANSITION_FORBIDDEN")
    assert.equal(await statusOf(working), "IN_PROGRESS")
    assert.equal(await call("head", working, "clarification"), "200")
    assert.equal(await call("admin", working, "done"), "200")
  } finally {
    delete process.env.UKETRO_FEATURE_EMPLOYEE_CABINET
  }

  // Платные работы без решения: заявку не переводят в работу (ТЗ 3.4.4).
  process.env.UKETRO_FEATURE_PAID_WORKS = "true"
  try {
    const paid = await newRequest({ paidWorkStatus: "PENDING" })
    assert.equal(await call("admin", paid, "in_progress"), "409 PAID_WORK_NOT_APPROVED")
    assert.equal(await statusOf(paid), "NEW")
    assert.equal(await prisma.requestEvent.count({ where: { requestId: paid } }), 0)
  } finally {
    delete process.env.UKETRO_FEATURE_PAID_WORKS
  }
})

import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import type { DomainEvent } from "../../lib/events/publish"
import { createPrismaDeadlineSource } from "../../lib/notifications/deadlines/prisma-source"
import { paidWorkProductionDeps } from "../../lib/paid-works/production"
import { createLoadRequestCard } from "../../lib/requests/card-loader"
import { addDependency, removeDependency, unblockDependentsAfterDone } from "../../lib/requests/dependencies"
import { addParticipant } from "../../lib/requests/participants"
import { applyPlaybook } from "../../lib/requests/playbooks"
import { reconcileRecurringTasks, spawnNextIteration } from "../../lib/requests/recurrence"
import { transition } from "../../lib/requests/state-machine"
import { cancelParentWithSubtasks, createSubtask, listSubtasks } from "../../lib/requests/subtasks"

process.env.UKETRO_FEATURE_HELPDESK = "true"
process.env.UKETRO_FEATURE_DEPARTMENTS = "true"
process.env.UKETRO_FEATURE_REQUEST_SUBTASKS = "true"
process.env.UKETRO_FEATURE_REPORTS = "true"
process.env.UKETRO_FEATURE_PAID_WORKS = "true"
process.env.APP_BASE_URL = "http://127.0.0.1:3000"

const prisma = new PrismaClient()
const tag = `sub-${Date.now()}`
const ids: Record<string, string> = {}
const cookies: Record<string, string> = {}
const published: DomainEvent[] = []
const deps = {
  db: prisma,
  publish: async (event: DomainEvent) => void published.push(event),
}
const actor = (key: string, role: string, departmentId: string | null = null) => ({
  id: ids[key],
  role,
  departmentId,
})

async function createRootRequest(over: Record<string, unknown> = {}) {
  const row = await prisma.request.create({
    data: {
      premiseId: ids.premise,
      authorId: ids.tenant,
      departmentId: ids.deptA,
      type: "GENERAL",
      priority: "MEDIUM",
      status: "NEW",
      subject: `Корневая заявка ${tag}`,
      description: "Тест PR-B",
      slaDeadline: new Date(Date.now() + 86_400_000),
      ...over,
    },
  })
  return row
}

before(async () => {
  ids.deptA = (await prisma.department.create({ data: { name: `Отдел А ${tag}`, kind: "MAINTENANCE" } })).id
  ids.deptB = (await prisma.department.create({ data: { name: `Отдел Б ${tag}`, kind: "CLEANING" } })).id

  const { createUserSession } = await import("../../lib/auth/session-service")
  for (const [key, role, dept] of [
    ["admin", "ADMIN", null],
    ["headA", "DEPT_HEAD", ids.deptA],
    ["headB", "DEPT_HEAD", ids.deptB],
    ["officer", "CONTRACT_OFFICER", ids.deptA],
    ["empA", "EMPLOYEE", ids.deptA],
    ["empB", "EMPLOYEE", ids.deptB],
    ["tenant", "TENANT", null],
  ] as const) {
    const row = await prisma.user.create({
      data: {
        email: `${key}-${tag}@itest.local`,
        password: "x",
        firstName: key,
        lastName: "Тест",
        phone: "+70000000000",
        role,
        departmentId: dept,
      },
    })
    ids[key] = row.id
    const session = await createUserSession({ userId: row.id, role, sessionVersion: 1, ipAddress: null, userAgent: null })
    cookies[key] = `uketro_session=${session.cookieValue}`
  }

  await prisma.department.update({ where: { id: ids.deptA }, data: { headId: ids.headA } })
  await prisma.department.update({ where: { id: ids.deptB }, data: { headId: ids.headB } })

  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "ул. Тестовая, 1", totalArea: 100, floors: 2 } })).id
  ids.premise = (await prisma.premise.create({
    data: { buildingId: ids.building, number: "101", floor: 1, area: 50, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant },
  })).id
})

after(async () => {
  const userIds = ["admin", "headA", "headB", "officer", "empA", "empB", "tenant"].map((key) => ids[key])
  await prisma.request.deleteMany({ where: { premise: { buildingId: ids.building } } })
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.department.updateMany({ where: { id: { in: [ids.deptA, ids.deptB] } }, data: { headId: null } })
  await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.department.deleteMany({ where: { id: { in: [ids.deptA, ids.deptB] } } })
  await prisma.$disconnect()
})

test("PG17 CHECK constraints reject depth=2, mismatched parentId/depth and dependency self-reference; partial index exists", async () => {
  const root = await createRootRequest()
  const sub = await createSubtask(root.id, { subject: "Этап 1", departmentId: ids.deptB }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)

  // depth = 2 запрещено CHECK.
  await assert.rejects(
    prisma.$executeRaw`
      INSERT INTO "Request" ("id", "premiseId", "authorId", "type", "priority", "subject", "description", "status", "slaDeadline", "parentId", "depth")
      VALUES (${`bad-depth2-${tag}`}, ${ids.premise}, ${ids.headA}, 'GENERAL', 'MEDIUM', 'Bad', '', 'NEW', NOW() + interval '1 day', ${sub.id}, 2)
    `,
    /Request_depth_parent_check|check constraint/i,
  )

  // parentId IS NULL && depth = 1 запрещено CHECK.
  await assert.rejects(
    prisma.$executeRaw`
      INSERT INTO "Request" ("id", "premiseId", "authorId", "type", "priority", "subject", "description", "status", "slaDeadline", "parentId", "depth")
      VALUES (${`bad-orphan-${tag}`}, ${ids.premise}, ${ids.headA}, 'GENERAL', 'MEDIUM', 'Bad', '', 'NEW', NOW() + interval '1 day', NULL, 1)
    `,
    /Request_depth_parent_check|check constraint/i,
  )

  // parentId IS NOT NULL && depth = 0 запрещено CHECK.
  await assert.rejects(
    prisma.$executeRaw`
      INSERT INTO "Request" ("id", "premiseId", "authorId", "type", "priority", "subject", "description", "status", "slaDeadline", "parentId", "depth")
      VALUES (${`bad-zero-${tag}`}, ${ids.premise}, ${ids.headA}, 'GENERAL', 'MEDIUM', 'Bad', '', 'NEW', NOW() + interval '1 day', ${root.id}, 0)
    `,
    /Request_depth_parent_check|check constraint/i,
  )

  // Самоссылка fromRequestId = toRequestId запрещена CHECK.
  await assert.rejects(
    prisma.$executeRaw`
      INSERT INTO "RequestDependency" ("id", "parentRequestId", "fromRequestId", "toRequestId", "createdById")
      VALUES (${`bad-self-${tag}`}, ${root.id}, ${sub.id}, ${sub.id}, ${ids.headA})
    `,
    /RequestDependency_no_self_ref_check|check constraint/i,
  )

  // Частичный индекс корневых заявок присутствует.
  const indexes = await prisma.$queryRaw<Array<{ indexdef: string }>>`
    SELECT indexdef FROM pg_indexes WHERE tablename = 'Request' AND indexname = 'Request_root_status_createdAt_idx'
  `
  assert.equal(indexes.length, 1)
  assert.match(indexes[0].indexdef, /WHERE \("parentId" IS NULL\)/)
})

test("parallel opposite dependencies A->B and B->A under FOR UPDATE never create a cycle (exactly one 409 DEPENDENCY_CYCLE)", async () => {
  const root = await createRootRequest()
  const subA = await createSubtask(root.id, { subject: "A", departmentId: ids.deptA }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  const subB = await createSubtask(root.id, { subject: "B", departmentId: ids.deptA }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)

  const outcomes = await Promise.allSettled([
    addDependency({ fromRequestId: subA.id, toRequestId: subB.id }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps),
    addDependency({ fromRequestId: subB.id, toRequestId: subA.id }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps),
  ])

  const fulfilled = outcomes.filter((item) => item.status === "fulfilled")
  const rejected = outcomes.filter((item): item is PromiseRejectedResult => item.status === "rejected")
  assert.equal(fulfilled.length, 1, "ровно одна связь должна пройти")
  assert.equal(rejected.length, 1, "вторая встречная связь должна отклониться")
  assert.equal((rejected[0].reason as { code?: string; status?: number }).status, 409)
  assert.equal((rejected[0].reason as { code?: string }).code, "DEPENDENCY_CYCLE")
  assert.equal(await prisma.requestDependency.count({ where: { parentRequestId: root.id } }), 1)
})

test("DEPT_HEAD closes complex parent (409 while open, 200 after subtasks done), 2-tap subtask close and idempotent unblock", async () => {
  published.length = 0
  const root = await createRootRequest({ status: "NEW" })
  const s1 = await createSubtask(root.id, { subject: "Этап 1", departmentId: ids.deptA, assignedToId: ids.empA }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  const s2 = await createSubtask(
    root.id,
    { subject: "Этап 2", departmentId: ids.deptB, assignedToId: ids.empB, blockedByIds: [s1.id] },
    actor("headA", "DEPT_HEAD", ids.deptA),
    {},
    deps,
  )
  assert.equal(s2.isBlocked, true)
  assert.ok(s2.blockedAt)

  // Нельзя стартовать заблокированную подзадачу.
  await assert.rejects(
    transition(s2.id, "start", actor("empB", "EMPLOYEE", ids.deptB), {}, {}, deps),
    (error: { status?: number; code?: string }) => error.status === 409 && error.code === "DEPENDENCY_BLOCKED",
  )

  // Нельзя закрыть родителя при открытых подзадачах.
  await assert.rejects(
    transition(root.id, "complete", actor("headA", "DEPT_HEAD", ids.deptA), {}, {}, deps),
    (error: { status?: number; code?: string }) => error.status === 409 && error.code === "SUBTASKS_INCOMPLETE",
  )

  // 2-таповый цикл для s1 (ASSIGNED -> start -> IN_PROGRESS -> complete -> DONE) без acceptedByName!
  assert.equal((await transition(s1.id, "start", actor("empA", "EMPLOYEE", ids.deptA), {}, {}, deps)).request.status, "IN_PROGRESS")
  assert.equal((await transition(s1.id, "complete", actor("empA", "EMPLOYEE", ids.deptA), {}, {}, deps)).request.status, "DONE")

  // s2 автоматически разблокирована после коммита; повторный вызов идемпотентен.
  const s2After = await prisma.request.findUniqueOrThrow({ where: { id: s2.id } })
  assert.equal(s2After.blockedAt, null)
  assert.equal(published.filter((e) => e.type === "request.unblocked" && e.requestId === s2.id).length, 1)
  assert.deepEqual(await unblockDependentsAfterDone(s1.id, deps), [])
  assert.equal(published.filter((e) => e.type === "request.unblocked" && e.requestId === s2.id).length, 1)

  // Закрываем s2 за 2 тапа.
  await transition(s2.id, "start", actor("empB", "EMPLOYEE", ids.deptB), {}, {}, deps)
  await transition(s2.id, "complete", actor("empB", "EMPLOYEE", ids.deptB), {}, {}, deps)
  assert.equal(published.some((e) => e.type === "request.allSubtasksDone" && e.requestId === root.id), true)

  // DEPT_HEAD закрывает комплексного родителя напрямую из NEW без accept -> start и без acceptedByName!
  const closed = await transition(root.id, "complete", actor("headA", "DEPT_HEAD", ids.deptA), {}, {}, deps)
  assert.equal(closed.request.status, "DONE")
})

test("cascading cancel cancels cross-department IN_PROGRESS and RETURNED subtasks atomically", async () => {
  const root = await createRootRequest({ status: "NEW" })
  const sInProg = await createSubtask(root.id, { subject: "В работе (отдел Б)", departmentId: ids.deptB, assignedToId: ids.empB }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  const sReturned = await createSubtask(root.id, { subject: "На доработке (отдел Б)", departmentId: ids.deptB, assignedToId: ids.empB }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)

  await transition(sInProg.id, "start", actor("empB", "EMPLOYEE", ids.deptB), {}, {}, deps)
  await prisma.request.update({ where: { id: sReturned.id }, data: { status: "RETURNED" } })

  // Менеджер родителя (headA) каскадно отменяет родителя и обе кросс-отдельские подзадачи!
  await cancelParentWithSubtasks(root.id, actor("headA", "DEPT_HEAD", ids.deptA), "Арендатор отозвал заявку", {}, deps)

  const [r, c1, c2] = await Promise.all([
    prisma.request.findUniqueOrThrow({ where: { id: root.id } }),
    prisma.request.findUniqueOrThrow({ where: { id: sInProg.id } }),
    prisma.request.findUniqueOrThrow({ where: { id: sReturned.id } }),
  ])
  assert.equal(r.status, "CANCELLED")
  assert.equal(c1.status, "CANCELLED")
  assert.equal(c2.status, "CANCELLED")
})

test("parent DEPT_HEAD can assign and update slaDeadline on a cross-department subtask via PATCH /api/requests/[id]", async () => {
  const { PATCH: patchRequest } = await import("../../app/api/requests/[id]/route")
  const root = await createRootRequest({ departmentId: ids.deptA })
  const crossSub = await createSubtask(root.id, { subject: "Кросс-отдельская задача", departmentId: ids.deptB }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  const newDeadline = "2027-02-15T10:00:00.000Z"

  const res = await patchRequest(
    new Request(`http://127.0.0.1:3000/api/requests/${crossSub.id}`, {
      method: "PATCH",
      headers: { cookie: cookies.headA, origin: "http://127.0.0.1:3000", "content-type": "application/json" },
      body: JSON.stringify({ assignedToId: ids.empB, slaDeadline: newDeadline }),
    }),
    { params: Promise.resolve({ id: crossSub.id }) },
  )
  assert.equal(res.status, 200)
  const updated = await prisma.request.findUniqueOrThrow({ where: { id: crossSub.id } })
  assert.equal(updated.assignedToId, ids.empB)
  assert.equal(updated.departmentId, ids.deptB)
  assert.equal(updated.slaDeadline.toISOString(), newDeadline)
})

test("direct cancel of blocking subtask emits request.dependencyAttention without auto-unblocking", async () => {
  published.length = 0
  const root = await createRootRequest()
  const s1 = await createSubtask(root.id, { subject: "Блокер", departmentId: ids.deptA }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  const s2 = await createSubtask(root.id, { subject: "Ждёт", departmentId: ids.deptA, blockedByIds: [s1.id] }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)

  await transition(s1.id, "cancel", actor("headA", "DEPT_HEAD", ids.deptA), { reason: "Этап отменён отдельно" }, {}, deps)
  assert.ok((await prisma.request.findUniqueOrThrow({ where: { id: s2.id } })).blockedAt, "блок не должен сниматься автоматически")
  assert.equal(published.some((e) => e.type === "request.dependencyAttention" && e.requestId === s2.id), true)

  const dep = await prisma.requestDependency.findFirstOrThrow({ where: { fromRequestId: s1.id, toRequestId: s2.id } })
  await removeDependency(root.id, dep.id, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: s2.id } })).blockedAt, null)
})

test("blast radius: overview, reports, deadlines, TENANT 404, DEPT_HEAD authorId leak prevention, paidWork & recurrence forbidden", async () => {
  const { GET: getOverview } = await import("../../app/api/admin/overview/route")
  const { GET: getReports } = await import("../../app/api/admin/reports/route")
  const { GET: getRequest } = await import("../../app/api/requests/[id]/route")
  const { PATCH: patchStatus } = await import("../../app/api/requests/[id]/status/route")

  const call = (handler: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>, who: string, url: string, id = "") =>
    handler(
      new Request(`http://127.0.0.1:3000${url}`, {
        headers: { cookie: cookies[who], origin: "http://127.0.0.1:3000" },
      }),
      { params: Promise.resolve({ id }) },
    )

  const beforeOverview = (await (await call(getOverview as never, "admin", "/api/admin/overview")).json()) as {
    overview: { newRequests: number; inProgress: number }
  }
  const beforeReports = (await (await call(getReports as never, "admin", "/api/admin/reports")).json()) as {
    rows: Array<{ id: string }>
  }

  const root = await createRootRequest({
    status: "NEW",
    isPlanned: true,
    recurrence: "MONTHLY",
    slaDeadline: new Date(Date.now() + 3_600_000),
  })
  const sub1 = await createSubtask(root.id, { subject: "Открытая подзадача", departmentId: ids.deptB }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  const sub2 = await createSubtask(
    root.id,
    { subject: "Заблокированная подзадача", departmentId: ids.deptB, blockedByIds: [sub1.id] },
    actor("headA", "DEPT_HEAD", ids.deptA),
    {},
    deps,
  )

  // overview и reports считают только +1 корневую заявку, не +3!
  const afterOverview = (await (await call(getOverview as never, "admin", "/api/admin/overview")).json()) as {
    overview: { newRequests: number; inProgress: number }
  }
  const afterReports = (await (await call(getReports as never, "admin", "/api/admin/reports")).json()) as {
    rows: Array<{ id: string }>
  }
  assert.equal(afterOverview.overview.newRequests, beforeOverview.overview.newRequests + 1)
  assert.equal(afterReports.rows.filter((r) => r.id === root.id).length, 1)
  assert.equal(afterReports.rows.filter((r) => r.id === sub1.id || r.id === sub2.id).length, 0)

  // deadlines исключает подзадачи и blockedAt != null.
  const now = new Date()
  const tracked = await createPrismaDeadlineSource(prisma).findTracked({
    now,
    dueAfter: new Date(now.getTime() - 86_400_000),
    dueBefore: new Date(now.getTime() + 7 * 86_400_000),
  })
  assert.equal(tracked.some((row) => row.id === root.id), true)
  assert.equal(tracked.some((row) => row.id === sub1.id || row.id === sub2.id), false)

  // Также проверим blockedAt != null на корневой записи (на случай прямого запроса источника).
  await prisma.request.update({ where: { id: root.id }, data: { blockedAt: new Date() } })
  const trackedBlocked = await createPrismaDeadlineSource(prisma).findTracked({
    now,
    dueAfter: new Date(now.getTime() - 86_400_000),
    dueBefore: new Date(now.getTime() + 7 * 86_400_000),
  })
  assert.equal(trackedBlocked.some((row) => row.id === root.id), false)
  await prisma.request.update({ where: { id: root.id }, data: { blockedAt: null } })

  // TENANT получает 404 на прямой ID подзадачи; на непланового родителя видит только tenantProgress.
  const tenantRoot = await createRootRequest({ status: "NEW", isPlanned: false })
  const tenantSub1 = await createSubtask(tenantRoot.id, { subject: "Этап А", departmentId: ids.deptB }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  await createSubtask(tenantRoot.id, { subject: "Этап Б", departmentId: ids.deptB, blockedByIds: [tenantSub1.id] }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  assert.equal((await call(getRequest as never, "tenant", `/api/requests/${tenantSub1.id}`, tenantSub1.id)).status, 404)
  const tenantRootCard = await createLoadRequestCard({ db: prisma })(tenantRoot.id, actor("tenant", "TENANT"))
  assert.ok(tenantRootCard)
  assert.deepEqual((tenantRootCard as { tenantProgress?: unknown }).tenantProgress, { done: 0, total: 2 })
  assert.equal("subtasks" in tenantRootCard, false)
  assert.equal("participants" in tenantRootCard, false)
  assert.equal("dependencies" in tenantRootCard, false)

  // DEPT_HEAD чужого отдела (headB) не видит чужую подзадачу через authorId!
  const foreignRoot = await createRootRequest({ departmentId: ids.deptA })
  const leakedCandidate = await createSubtask(foreignRoot.id, { subject: "Чужая", departmentId: ids.deptA }, actor("admin", "ADMIN"), {}, deps)
  await prisma.request.update({ where: { id: leakedCandidate.id }, data: { authorId: ids.headB } })
  assert.equal((await call(getRequest as never, "headB", `/api/requests/${leakedCandidate.id}`, leakedCandidate.id)).status, 404)

  // Legacy PATCH /api/requests/[id]/status отказывает DONE на родителе с открытыми подзадачами (409 SUBTASKS_INCOMPLETE).
  const legacyRes = await patchStatus(
    new Request(`http://127.0.0.1:3000/api/requests/${root.id}/status`, {
      method: "PATCH",
      headers: { cookie: cookies.admin, origin: "http://127.0.0.1:3000", "content-type": "application/json" },
      body: JSON.stringify({ status: "done" }),
    }),
    { params: Promise.resolve({ id: root.id }) },
  )
  assert.equal(legacyRes.status, 409)
  assert.equal((await legacyRes.json()).code, "SUBTASKS_INCOMPLETE")

  // Запрет PaidWorkApproval на depth = 1.
  await assert.rejects(
    paidWorkProductionDeps.applyChange(
      sub1.id,
      "NOT_REQUIRED",
      { status: "PENDING", basis: "Тест", requiredById: ids.officer },
      { type: "REQUIRED", actorId: ids.officer, fromStatus: "NOT_REQUIRED", toStatus: "PENDING", comment: "Тест" },
      { action: "require", actorId: ids.officer, reason: null, meta: { ip: null, userAgent: null } },
      null,
    ),
    (error: { status?: number; code?: string }) => error.status === 409 && error.code === "SUBTASK_PAID_WORK_FORBIDDEN",
  )

  // Запрет recurrence / spawnNextIteration на depth = 1.
  await assert.rejects(
    createSubtask(root.id, { subject: "Повторная", recurrence: "WEEKLY" }, actor("admin", "ADMIN"), {}, deps),
    (error: { status?: number; code?: string }) => error.status === 400 && error.code === "SUBTASK_RECURRENCE_FORBIDDEN",
  )
  await assert.rejects(
    spawnNextIteration(sub1.id, { actorId: ids.admin, mode: "platform" }, deps),
    (error: { status?: number; code?: string }) => error.status === 409 && error.code === "SUBTASK_RECURRENCE_FORBIDDEN",
  )
  const reconciled = await reconcileRecurringTasks({ mode: "platform", since: new Date(Date.now() - 86_400_000) }, deps)
  assert.equal(reconciled.created, 0)
})

test("applyPlaybook is idempotent, inherits parent slaDeadline, sets blockedAt only for dependent steps, and validates participants", async () => {
  published.length = 0
  const root = await createRootRequest({
    slaDeadline: new Date("2027-02-10T10:00:00.000Z"),
  })

  const first = await applyPlaybook(
    { parentId: root.id, playbookId: "lamp-procurement-mount", actor: actor("headA", "DEPT_HEAD", ids.deptA), idempotencyKey: `pb-${tag}` },
    deps,
  )
  assert.equal(first.replayed, false)
  assert.equal(first.createdIds.length, 3)

  const second = await applyPlaybook(
    { parentId: root.id, playbookId: "lamp-procurement-mount", actor: actor("headA", "DEPT_HEAD", ids.deptA), idempotencyKey: `pb-${tag}` },
    deps,
  )
  assert.equal(second.replayed, true)
  assert.deepEqual(second.createdIds, first.createdIds)

  const listed = await listSubtasks(root.id, actor("headA", "DEPT_HEAD", ids.deptA), deps)
  assert.equal(listed.subtasks.length, 3)
  for (const sub of listed.subtasks) {
    assert.equal(sub.slaDeadline.toISOString(), "2027-02-10T10:00:00.000Z")
  }
  assert.equal(listed.subtasks[0].isBlocked, false)
  assert.equal(listed.subtasks[1].isBlocked, true)
  assert.equal(listed.subtasks[2].isBlocked, true)
  assert.equal(published.filter((e) => e.type === "request.created").length, 1, "уведомление только для стартового этапа")

  // Участники CO_ASSIGNEE / OBSERVER.
  const added = await addParticipant(listed.subtasks[0].id, { userId: ids.empB, role: "CO_ASSIGNEE" }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  assert.equal(added.created, true)
  const dup = await addParticipant(listed.subtasks[0].id, { userId: ids.empB, role: "CO_ASSIGNEE" }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps)
  assert.equal(dup.created, false)
  await assert.rejects(
    addParticipant(listed.subtasks[0].id, { userId: ids.tenant, role: "OBSERVER" }, actor("headA", "DEPT_HEAD", ids.deptA), {}, deps),
    (error: { status?: number; code?: string }) => error.status === 400 && error.code === "VALIDATION_ERROR",
  )
})

test("regression: when requestSubtasks=false existing routes still hide subtasks from TENANT and DEPT_HEAD authorId", async () => {
  const prev = process.env.UKETRO_FEATURE_REQUEST_SUBTASKS
  process.env.UKETRO_FEATURE_REQUEST_SUBTASKS = "false"
  try {
    const root = await createRootRequest({ departmentId: ids.deptA })
    const sub = await prisma.request.create({
      data: {
        parentId: root.id,
        depth: 1,
        subtaskSeq: 1,
        premiseId: ids.premise,
        authorId: ids.tenant,
        departmentId: ids.deptA,
        type: "GENERAL",
        priority: "MEDIUM",
        status: "NEW",
        subject: "Подзадача при выключенном флаге",
        description: "",
        slaDeadline: root.slaDeadline,
      },
    })
    assert.equal(await createLoadRequestCard({ db: prisma })(sub.id, actor("tenant", "TENANT"), {}), null)
    const rootCard = await createLoadRequestCard({ db: prisma })(root.id, actor("tenant", "TENANT"), {})
    assert.ok(rootCard)
    assert.equal("tenantProgress" in rootCard, false)
  } finally {
    process.env.UKETRO_FEATURE_REQUEST_SUBTASKS = prev
  }
})

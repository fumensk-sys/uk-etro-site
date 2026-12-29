import assert from "node:assert/strict"
import test from "node:test"
import { canManageRequest, canSeeRequest, loadRequestScope, requestWhereForScope, type RequestScope } from "../lib/access/requests"
import { getCapability } from "../lib/capabilities"
import { domainEventSchema } from "../lib/notifications/events"
import { createPaidWorkHandlers, type PaidWorkDeps, type PaidWorkRow } from "../lib/paid-works/route"
import { createLoadRequestCard } from "../lib/requests/card-loader"
import { wouldCreateCycle } from "../lib/requests/dependencies"
import { validateParticipantRole } from "../lib/requests/participants"
import { listPlaybooks, playbookDefinitionSchema } from "../lib/requests/playbooks"
import { assertLegacyStatusAllowed, planTransition } from "../lib/requests/state-machine"
import { aggregateSubtaskProgress, createSubtaskSchema, formatSubtaskNumber, toTenantProgress } from "../lib/requests/subtasks"
import { getStage1Surface } from "../lib/stage1-surface"

const headScope: RequestScope = { managedDepartmentIds: ["d1"], narrowEmployees: true, subtasksEnabled: true }
const head = { id: "head-1", role: "DEPT_HEAD", departmentId: "d1" }
const master = { id: "emp-2", role: "EMPLOYEE", departmentId: "d2" }
const tenant = { id: "tenant-1", role: "TENANT", departmentId: null }

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn()
    return undefined
  } catch (error) {
    return (error as { code?: string }).code
  }
}

test("requestSubtasks capability is fail-closed and gates all new API routes", () => {
  assert.deepEqual(getCapability("requestSubtasks", {}), { enabled: false, reason: "next-stage" })
  assert.deepEqual(getCapability("requestSubtasks", { UKETRO_FEATURE_REQUEST_SUBTASKS: "1" }), { enabled: false, reason: "next-stage" })
  assert.equal(getCapability("requestSubtasks", { UKETRO_FEATURE_REQUEST_SUBTASKS: "true" }).enabled, true)

  const routes = [
    ["/api/helpdesk/playbooks", "GET"],
    ["/api/requests/r1/playbooks/move-renovation/apply", "POST"],
    ["/api/requests/r1/subtasks", "GET"],
    ["/api/requests/r1/subtasks", "POST"],
    ["/api/requests/r1/participants", "GET"],
    ["/api/requests/r1/participants", "POST"],
    ["/api/requests/r1/participants/p1", "DELETE"],
    ["/api/requests/r1/dependencies", "GET"],
    ["/api/requests/r1/dependencies", "POST"],
    ["/api/requests/r1/dependencies/dep1", "DELETE"],
  ] as const

  for (const [path, method] of routes) {
    assert.deepEqual(getStage1Surface(path, method, { env: {} }), { kind: "notFound", feature: "requestSubtasks" }, `${method} ${path} off`)
    const enabled = getStage1Surface(path, method, { env: { UKETRO_FEATURE_REQUEST_SUBTASKS: "true" } })
    assert.equal(enabled.kind, "allow", `${method} ${path} on`)
    const roles = enabled.requiredRoles as readonly string[] | undefined
    assert.ok(!roles?.includes("TENANT"), `${method} ${path} must exclude TENANT`)
    assert.ok(!roles?.includes("LANDLORD"), `${method} ${path} must exclude LANDLORD`)
  }
})

test("subtask progress aggregation, display number, tenant progress and non-null slaDeadline", () => {
  const d1 = new Date("2026-12-30T10:00:00.000Z")
  const d2 = new Date("2027-01-02T10:00:00.000Z")
  const d3 = new Date("2027-01-05T10:00:00.000Z")

  const summary = aggregateSubtaskProgress([
    { status: "DONE", slaDeadline: d1 },
    { status: "IN_PROGRESS", slaDeadline: d2 },
    { status: "CANCELLED", slaDeadline: d3 },
  ])
  assert.deepEqual(summary, {
    total: 3,
    active: 2,
    done: 1,
    open: 1,
    cancelled: 1,
    subtasksMaxDeadline: d2,
  })
  assert.deepEqual(toTenantProgress(summary), { done: 1, total: 2 })
  assert.equal(toTenantProgress({ active: 1, done: 0 }), null)
  assert.equal(formatSubtaskNumber(1024, 2), "№ 1024.2")

  assert.equal(createSubtaskSchema.safeParse({ subject: "Этап", slaDeadline: null }).success, false)
  assert.equal(createSubtaskSchema.safeParse({ subject: "Этап", slaDeadline: "not-a-date" }).success, false)
  assert.equal(createSubtaskSchema.safeParse({ subject: "Этап" }).success, true)
})

test("wouldCreateCycle detects self-loops, direct cycles and transitive cycles", () => {
  assert.equal(wouldCreateCycle([], "A", "A"), true)
  assert.equal(wouldCreateCycle([{ fromRequestId: "A", toRequestId: "B" }], "B", "A"), true)
  assert.equal(
    wouldCreateCycle(
      [
        { fromRequestId: "A", toRequestId: "B" },
        { fromRequestId: "B", toRequestId: "C" },
      ],
      "C",
      "A",
    ),
    true,
  )
  assert.equal(
    wouldCreateCycle(
      [
        { fromRequestId: "A", toRequestId: "B" },
        { fromRequestId: "B", toRequestId: "C" },
      ],
      "A",
      "C",
    ),
    false,
  )
})

test("participant role validation allows only staff roles and restricts CO_ASSIGNEE", () => {
  validateParticipantRole("EMPLOYEE", "CO_ASSIGNEE")
  validateParticipantRole("DEPT_HEAD", "CO_ASSIGNEE")
  assert.equal(errorCode(() => validateParticipantRole("ADMIN", "CO_ASSIGNEE")), "VALIDATION_ERROR")
  assert.equal(errorCode(() => validateParticipantRole("CONTRACT_OFFICER", "CO_ASSIGNEE")), "VALIDATION_ERROR")
  for (const role of ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"]) {
    validateParticipantRole(role, "OBSERVER")
  }
  for (const role of ["TENANT", "LANDLORD", "LEAD"]) {
    assert.equal(errorCode(() => validateParticipantRole(role, "OBSERVER")), "VALIDATION_ERROR", role)
    assert.equal(errorCode(() => validateParticipantRole(role, "CO_ASSIGNEE")), "VALIDATION_ERROR", role)
  }
})

test("starter playbooks registry contains 2 acyclic playbooks and Zod rejects cycles", () => {
  const playbooks = listPlaybooks()
  assert.equal(playbooks.length, 2)
  assert.deepEqual(playbooks.map((item) => item.id), ["move-renovation", "lamp-procurement-mount"])
  for (const item of playbooks) {
    assert.equal(playbookDefinitionSchema.safeParse(item).success, true, item.id)
  }

  const cyclic = {
    id: "cyclic",
    name: "Цикл",
    steps: [
      { key: "a", title: "A", category: "GENERAL", dependsOn: ["b"] },
      { key: "b", title: "B", category: "GENERAL", dependsOn: ["a"] },
    ],
  }
  assert.equal(playbookDefinitionSchema.safeParse(cyclic).success, false)

  const missingDep = {
    id: "missing",
    name: "Нет шага",
    steps: [{ key: "a", title: "A", category: "GENERAL", dependsOn: ["ghost"] }],
  }
  assert.equal(playbookDefinitionSchema.safeParse(missingDep).success, false)
})

test("state-machine: complex parent close, 2-tap subtask cycle, cascade cancel and synchronous assertLegacyStatusAllowed", () => {
  // DEPT_HEAD закрывает комплексного родителя из NEW / ASSIGNED / ACCEPTED / IN_PROGRESS без accept -> start и без acceptedByName.
  for (const status of ["NEW", "ASSIGNED", "ACCEPTED", "IN_PROGRESS"] as const) {
    const plan = planTransition({
      request: { status, assignedToId: null, authorId: tenant.id, departmentId: "d1", depth: 0, hasSubtasks: true, openSubtasksCount: 0 },
      action: "complete",
      actor: head,
      scope: headScope,
      payload: {},
    })
    assert.equal(plan.toStatus, "DONE", status)
  }
  assert.equal(
    errorCode(() =>
      planTransition({
        request: { status: "IN_PROGRESS", assignedToId: null, authorId: tenant.id, departmentId: "d1", depth: 0, hasSubtasks: true, openSubtasksCount: 2 },
        action: "complete",
        actor: head,
        scope: headScope,
        payload: {},
      }),
    ),
    "SUBTASKS_INCOMPLETE",
  )

  // 2-таповый цикл подзадачи (depth = 1): ASSIGNED -> start -> IN_PROGRESS -> complete -> DONE без acceptedByName.
  const started = planTransition({
    request: { status: "ASSIGNED", assignedToId: master.id, authorId: head.id, departmentId: "d2", parentId: "p1", depth: 1 },
    action: "start",
    actor: master,
    scope: { managedDepartmentIds: [], narrowEmployees: true },
  })
  assert.equal(started.toStatus, "IN_PROGRESS")
  const completed = planTransition({
    request: { status: "IN_PROGRESS", assignedToId: master.id, authorId: head.id, departmentId: "d2", parentId: "p1", depth: 1 },
    action: "complete",
    actor: master,
    scope: { managedDepartmentIds: [], narrowEmployees: true },
    payload: {},
  })
  assert.equal(completed.toStatus, "DONE")

  // Каскадная отмена подзадачи из IN_PROGRESS / RETURNED менеджером родительской заявки.
  for (const status of ["IN_PROGRESS", "RETURNED"] as const) {
    const cancelled = planTransition({
      request: {
        status,
        assignedToId: master.id,
        authorId: head.id,
        departmentId: "d2",
        parentId: "p1",
        depth: 1,
        parent: { id: "p1", departmentId: "d1", authorId: tenant.id, assignedToId: null },
      },
      action: "cancel",
      actor: head,
      scope: headScope,
      payload: { reason: "Отмена родительской заявки" },
      cascadeFromParent: true,
    })
    assert.equal(cancelled.toStatus, "CANCELLED", status)
    assert.equal(cancelled.eventPayload.cascadedFromParentId, "p1")
  }

  // Синхронный assertLegacyStatusAllowed блокирует DONE при openSubtasksCount > 0.
  assert.equal(
    errorCode(() =>
      assertLegacyStatusAllowed({
        request: { status: "IN_PROGRESS", paidWorkStatus: "NOT_REQUIRED" },
        toStatus: "DONE",
        actor: { role: "ADMIN" },
        openSubtasksCount: 1,
      }),
    ),
    "SUBTASKS_INCOMPLETE",
  )
})

test("access control: TENANT blocked from subtasks, DEPT_HEAD cannot leak foreign subtasks via authorId, parent manager controls cross-dept subtasks", async () => {
  assert.equal(
    canSeeRequest(tenant, { authorId: tenant.id, assignedToId: null, departmentId: "d1", isPlanned: false, parentId: "p1", depth: 1 }, headScope),
    false,
  )
  // Чужая подзадача, где DEPT_HEAD указан как authorId, но родитель и сама подзадача в d2 — не видна!
  assert.equal(
    canSeeRequest(
      head,
      {
        authorId: head.id,
        assignedToId: null,
        departmentId: "d2",
        isPlanned: false,
        parentId: "p-foreign",
        depth: 1,
        parent: { departmentId: "d2" },
      },
      headScope,
    ),
    false,
  )
  // Кросс-отдельская подзадача своего родителя (parent.departmentId === "d1") видна и управляема!
  const ownParentSubtask = {
    authorId: "other-author",
    assignedToId: master.id,
    departmentId: "d2",
    isPlanned: false,
    parentId: "p-own",
    depth: 1,
    parent: { departmentId: "d1" },
  }
  assert.equal(canSeeRequest(head, ownParentSubtask, headScope), true)
  assert.equal(canManageRequest(head, ownParentSubtask, headScope), true)

  // При requestSubtasks=true requestWhereForScope ограничивает authorId до parentId: null.
  const where = requestWhereForScope(head, headScope)
  assert.ok(where.OR?.some((clause) => "authorId" in clause && clause.authorId === head.id && clause.parentId === null))
  assert.ok(where.OR?.some((clause) => "parent" in clause))

  // При requestSubtasks=false loadRequestScope не добавляет лишнее поле subtasksEnabled.
  const offScope = await loadRequestScope(head, { managedDepartmentIds: async () => ["d1"], env: {} })
  assert.equal("subtasksEnabled" in offScope, false)
})

test("loadRequestCard for TENANT hides subtasks/participants/dependencies and returns only safe tenantProgress when flag is on", async () => {
  const baseRow = (over: Record<string, unknown> = {}) => ({
    id: "req-root",
    number: 1001,
    parentId: null,
    depth: 0,
    subtaskSeq: null,
    blockedAt: null,
    premiseId: "prem-1",
    authorId: tenant.id,
    assignedToId: null,
    departmentId: "d1",
    type: "ELECTRICAL",
    priority: "MEDIUM",
    subject: "Ремонт",
    description: "Описание",
    status: "IN_PROGRESS",
    slaDeadline: new Date("2026-12-30T10:00:00.000Z"),
    completedAt: null,
    rating: null,
    ratingComment: null,
    ratedAt: null,
    isPlanned: false,
    recurrence: "NONE",
    externalAddress: "",
    externalAddressNote: "",
    paidWorkStatus: "NOT_REQUIRED",
    createdAt: new Date("2026-12-29T10:00:00.000Z"),
    author: { id: tenant.id, firstName: "Иван", lastName: "Арендатор", email: "t@example.test", role: "TENANT" },
    assignedTo: null,
    department: { id: "d1", name: "Эксплуатация" },
    premise: null,
    workType: null,
    comments: [],
    attachments: [],
    paidWork: null,
    parent: null,
    ...over,
  })

  const makeLoader = (row: Record<string, unknown>, subtasks: Array<{ status: string; slaDeadline: Date }>) =>
    createLoadRequestCard({
      loadScope: async () => ({ managedDepartmentIds: [], narrowEmployees: true, subtasksEnabled: true }),
      readAttachmentSize: async () => null,
      db: {
        request: {
          findFirst: async () => row,
          findMany: async () => subtasks,
        },
        requestEvent: { findMany: async () => [] },
      } as never,
    })

  // Прямой доступ TENANT к подзадаче → null (404).
  const subLoader = makeLoader(baseRow({ id: "sub-1", parentId: "req-root", depth: 1, subtaskSeq: 1 }), [])
  assert.equal(await subLoader("sub-1", tenant, { UKETRO_FEATURE_REQUEST_SUBTASKS: "true" }), null)

  // Доступ TENANT к родителю → только безопасный tenantProgress, без подзадач/участников/зависимостей.
  const rootLoader = makeLoader(baseRow(), [
    { status: "DONE", slaDeadline: new Date("2026-12-30T10:00:00.000Z") },
    { status: "IN_PROGRESS", slaDeadline: new Date("2026-12-31T10:00:00.000Z") },
    { status: "CANCELLED", slaDeadline: new Date("2027-01-01T10:00:00.000Z") },
  ])
  const card = await rootLoader("req-root", tenant, { UKETRO_FEATURE_REQUEST_SUBTASKS: "true" })
  assert.ok(card)
  assert.deepEqual((card as { tenantProgress?: unknown }).tenantProgress, { done: 1, total: 2 })
  assert.equal("subtasks" in card, false)
  assert.equal("participants" in card, false)
  assert.equal("dependencies" in card, false)

  // При выключенном флаге tenantProgress вообще не добавляется.
  const offCard = await rootLoader("req-root", tenant, {})
  assert.ok(offCard)
  assert.equal("tenantProgress" in offCard, false)
})

test("paid works handler rejects subtask (depth = 1) with 409 SUBTASK_PAID_WORK_FORBIDDEN", async () => {
  const subtaskRow: PaidWorkRow = {
    requestId: "sub-1",
    parentId: "root-1",
    depth: 1,
    subject: "Подзадача",
    paidWorkStatus: "NOT_REQUIRED",
    requestStatus: "NEW",
    externalAddress: "",
    premiseLabel: null,
    assigneeName: null,
    approval: null,
  }
  const deps: PaidWorkDeps = {
    env: { UKETRO_FEATURE_PAID_WORKS: "true" },
    requireSameOrigin() {},
    requireUser: async () => ({ id: "co-1", role: "CONTRACT_OFFICER", departmentId: null }),
    listQueue: async () => [],
    findPaidWork: async () => subtaskRow,
    applyChange: async () => ({ eventId: "e1" }),
    onDecision: async () => null,
    addDocument: async () => null,
  }
  const api = createPaidWorkHandlers(deps)
  const res = await api.PATCH(
    new Request("http://localhost/api/paid-works/sub-1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "require", basis: "Проверка запрета" }),
    }),
    { params: Promise.resolve({ requestId: "sub-1" }) },
  )
  assert.equal(res.status, 409)
  assert.equal((await res.json()).code, "SUBTASK_PAID_WORK_FORBIDDEN")
})

test("new notification domain events match domainEventSchema", () => {
  for (const type of ["request.unblocked", "request.allSubtasksDone", "request.dependencyAttention"] as const) {
    const parsed = domainEventSchema.safeParse({
      type,
      requestId: "req-1",
      actorId: null,
      fromStatus: null,
      toStatus: null,
      assigneeId: null,
      previousAssigneeId: null,
      departmentId: null,
      occurredAt: new Date("2026-12-29T10:00:00.000Z").toISOString(),
    })
    assert.equal(parsed.success, true, type)
  }
})

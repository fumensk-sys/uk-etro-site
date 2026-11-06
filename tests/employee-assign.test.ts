import assert from "node:assert/strict"
import test from "node:test"
import { createAssignHandler, type AssignDeps } from "../lib/employee/team"
import { getStage1Surface } from "../lib/stage1-surface"

const KEY = "9f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f"

const tasks: Record<string, { id: string; status: string; assignedToId: string | null; departmentId: string | null }> = {
  free: { id: "free", status: "NEW", assignedToId: null, departmentId: "plumbing" },
  taken: { id: "taken", status: "ON_APPROVAL", assignedToId: "morozov", departmentId: "plumbing" },
  other: { id: "other", status: "NEW", assignedToId: null, departmentId: "cleaning" },
  nodept: { id: "nodept", status: "NEW", assignedToId: null, departmentId: null },
}

const members: Record<string, { id: string; role: string; isActive: boolean; departmentId: string | null }> = {
  morozov: { id: "morozov", role: "EMPLOYEE", isActive: true, departmentId: "plumbing" },
  ivanov: { id: "ivanov", role: "EMPLOYEE", isActive: true, departmentId: "plumbing" },
  gone: { id: "gone", role: "EMPLOYEE", isActive: false, departmentId: "plumbing" },
  cleaner: { id: "cleaner", role: "EMPLOYEE", isActive: true, departmentId: "cleaning" },
  officer: { id: "officer", role: "CONTRACT_OFFICER", isActive: true, departmentId: "plumbing" },
}

function harness(actor = { id: "head", role: "DEPT_HEAD" }, managed = ["plumbing"]) {
  const calls: Array<{ id: string; action: string; payload?: Record<string, unknown>; key?: string }> = []
  const deps: AssignDeps = {
    isEnabled: () => true,
    requireCurrentUser: async () => actor,
    managedDepartments: async () => managed,
    findTask: async (id) => tasks[id] ?? null,
    findMember: async (id) => members[id] ?? null,
    transition: async (id, action, _actor, payload, options) => {
      calls.push({ id, action, payload, key: options?.idempotencyKey })
      return { request: { id, status: "ASSIGNED", assignedToId: String(payload?.assigneeId) }, event: { id: "e1", action }, replayed: false }
    },
    clientIp: () => null,
  }
  return { POST: createAssignHandler(deps), calls }
}

const post = (id: string, body: unknown) =>
  new Request(`http://localhost/api/employee/team/tasks/${id}/assign`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

test("head assigns a task of their department to its member through transition('assign')", async () => {
  const { POST, calls } = harness()
  const response = await POST(post("free", { assigneeId: "ivanov", idempotencyKey: KEY }), ctx("free"))
  assert.equal(response.status, 200)
  assert.deepEqual(calls[0], {
    id: "free",
    action: "assign",
    payload: { assigneeId: "ivanov", reason: undefined, comment: undefined },
    key: `employee-assign:${KEY}`,
  })
})

test("reassignment needs a reason; approval state is left to the platform (ТЗ 3.2.3)", async () => {
  const { POST, calls } = harness()
  const noReason = await POST(post("taken", { assigneeId: "ivanov", idempotencyKey: KEY }), ctx("taken"))
  assert.equal(noReason.status, 400)
  const ok = await POST(post("taken", { assigneeId: "ivanov", reason: "Сотрудник отсутствует", idempotencyKey: KEY }), ctx("taken"))
  assert.equal(ok.status, 200)
  assert.equal(calls[0].payload?.reason, "Сотрудник отсутствует")
  const other = await POST(post("taken", { assigneeId: "ivanov", reason: "Другая причина", idempotencyKey: KEY }), ctx("taken"))
  assert.equal(other.status, 400)
})

test("tasks outside the managed departments are 404 — nobody assigns them via the API", async () => {
  const { POST, calls } = harness()
  assert.equal((await POST(post("other", { assigneeId: "cleaner", idempotencyKey: KEY }), ctx("other"))).status, 404)
  assert.equal((await POST(post("nodept", { assigneeId: "ivanov", idempotencyKey: KEY }), ctx("nodept"))).status, 404)
  // Мастер без подразделений в управлении не может назначить себе заявку прямым запросом.
  const self = harness({ id: "morozov", role: "EMPLOYEE" }, [])
  assert.equal((await self.POST(post("free", { assigneeId: "morozov", idempotencyKey: KEY }), ctx("free"))).status, 404)
  assert.equal(calls.length + self.calls.length, 0)
  assert.equal((await harness({ id: "t", role: "TENANT" }).POST(post("free", { assigneeId: "ivanov", idempotencyKey: KEY }), ctx("free"))).status, 403)
})

test("assignee must be an active employee of the task's department", async () => {
  const { POST, calls } = harness()
  for (const assigneeId of ["gone", "cleaner", "officer", "nobody"]) {
    const response = await POST(post("free", { assigneeId, idempotencyKey: KEY }), ctx("free"))
    assert.equal(response.status, 422, assigneeId)
    assert.equal((await response.json()).code, "INVALID_ASSIGNEE")
  }
  assert.equal(calls.length, 0)
})

test("deputy with the EMPLOYEE role manages the department too", async () => {
  const { POST } = harness({ id: "deputy", role: "EMPLOYEE" }, ["plumbing"])
  assert.equal((await POST(post("free", { assigneeId: "ivanov", idempotencyKey: KEY }), ctx("free"))).status, 200)
})

test("assign API and the team page are registered under the cabinet flag", () => {
  const env = { UKETRO_FEATURE_EMPLOYEE_CABINET: "true" }
  assert.deepEqual(getStage1Surface("/api/employee/team/tasks/r1/assign", "POST", { env }), {
    kind: "allow",
    requiredRoles: ["EMPLOYEE", "DEPT_HEAD"],
  })
  assert.equal(getStage1Surface("/employee/team", "GET", { env }).kind, "allow")
})

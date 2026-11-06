import assert from "node:assert/strict"
import test from "node:test"
import type { RequestStatus } from "@prisma/client"
import type { RequestScope } from "../lib/access/requests"
import {
  assertLegacyStatusAllowed,
  planTransition,
  TRANSITIONS,
  type LegacyStatusCheck,
  type PlannedRequest,
  type TransitionPayload,
} from "../lib/requests/state-machine"

const scope = (managed: string[] = ["d1"], narrowEmployees = true): RequestScope => ({ managedDepartmentIds: managed, narrowEmployees })
const actors = {
  admin: { id: "admin", role: "ADMIN", departmentId: null },
  head: { id: "head", role: "DEPT_HEAD", departmentId: "d1" },
  officer: { id: "officer", role: "CONTRACT_OFFICER", departmentId: "dc" },
  master: { id: "master", role: "EMPLOYEE", departmentId: "d1" },
  other: { id: "other", role: "EMPLOYEE", departmentId: "d1" },
  tenant: { id: "tenant", role: "TENANT", departmentId: null },
}
const req = (status: RequestStatus, over: Partial<PlannedRequest> = {}): PlannedRequest => ({
  status,
  assignedToId: "master",
  authorId: "tenant",
  departmentId: "d1",
  ...over,
})

function plan(
  who: keyof typeof actors,
  status: RequestStatus,
  action: string,
  payload: TransitionPayload = {},
  over: Partial<PlannedRequest> = {},
  extra: { scope?: RequestScope; assigneeAtSubmission?: string | null } = {},
) {
  const actor = actors[who]
  return planTransition({
    request: req(status, over),
    action,
    actor,
    scope: extra.scope ?? (who === "head" ? scope(["d1"]) : scope([])),
    payload,
    assigneeAtSubmission: extra.assigneeAtSubmission,
  })
}

function code(fn: () => unknown): string | undefined {
  try {
    fn()
    return undefined
  } catch (error) {
    return (error as { code?: string }).code
  }
}

test("happy path: assign → accept → start → complete", () => {
  const assigned = plan("head", "NEW", "assign", { assigneeId: "master" }, { assignedToId: null })
  assert.equal(assigned.toStatus, "ASSIGNED")
  assert.equal(assigned.eventType, "request.assigned")
  assert.equal(assigned.assignedToId, "master")
  assert.equal(plan("master", "ASSIGNED", "accept").toStatus, "ACCEPTED")
  assert.equal(plan("master", "ACCEPTED", "start").toStatus, "IN_PROGRESS")
  const done = plan("master", "IN_PROGRESS", "complete", { acceptance: "ACCEPTED", acceptedByName: "Иван Петров" })
  assert.equal(done.toStatus, "DONE")
  assert.deepEqual(done.eventPayload, { acceptance: "ACCEPTED", acceptedByName: "Иван Петров", acceptedAt: null })
})

test("reassignment is request.reassigned and keeps ON_APPROVAL (ТЗ 3.2.3)", () => {
  const re = plan("admin", "IN_PROGRESS", "assign", { assigneeId: "other" })
  assert.equal(re.eventType, "request.reassigned")
  assert.equal(re.toStatus, "ASSIGNED")
  assert.equal(re.eventPayload.previousAssigneeId, "master")
  assert.equal(plan("admin", "ON_APPROVAL", "assign", { assigneeId: "other" }).toStatus, "ON_APPROVAL")
  assert.equal(code(() => plan("admin", "NEW", "assign", {})), "VALIDATION_ERROR")
})

test("approval: CONTRACT_OFFICER and ADMIN decide; new assignee must accept again", () => {
  assert.equal(plan("master", "IN_PROGRESS", "submit_for_approval").toStatus, "ON_APPROVAL")
  assert.equal(plan("officer", "ON_APPROVAL", "approve", {}, {}, { assigneeAtSubmission: "master" }).toStatus, "ACCEPTED")
  assert.equal(plan("officer", "ON_APPROVAL", "approve", {}, { assignedToId: "other" }, { assigneeAtSubmission: "master" }).toStatus, "ASSIGNED")
  assert.equal(plan("admin", "ON_APPROVAL", "decline_approval", { reason: "Нет бюджета" }).toStatus, "ACCEPTED")
  assert.equal(code(() => plan("officer", "ON_APPROVAL", "decline_approval", {})), "VALIDATION_ERROR")
  assert.equal(code(() => plan("head", "ON_APPROVAL", "approve")), "TRANSITION_FORBIDDEN")
  assert.equal(code(() => plan("master", "ON_APPROVAL", "approve")), "TRANSITION_FORBIDDEN")
})

test("completion requires acceptance data (ТЗ 3.2.5)", () => {
  assert.equal(code(() => plan("master", "IN_PROGRESS", "complete", {})), "VALIDATION_ERROR")
  assert.equal(code(() => plan("master", "IN_PROGRESS", "complete", { acceptance: "ACCEPTED" })), "VALIDATION_ERROR")
  assert.equal(code(() => plan("master", "IN_PROGRESS", "complete", { acceptance: "ABSENT" })), "VALIDATION_ERROR")
  assert.equal(code(() => plan("master", "IN_PROGRESS", "complete", { acceptance: "MAYBE" })), "VALIDATION_ERROR")
  const absent = plan("master", "IN_PROGRESS", "complete", { acceptance: "ABSENT", acceptanceReason: "Никого нет на объекте", acceptedAt: "2026-10-06T10:00:00+07:00" })
  assert.equal(absent.eventPayload.acceptanceReason, "Никого нет на объекте")
  assert.equal(absent.eventPayload.acceptedAt, "2026-10-06T10:00:00+07:00")
  assert.equal(code(() => plan("other", "IN_PROGRESS", "complete", { acceptance: "REFUSED", acceptanceReason: "x" })), "TRANSITION_FORBIDDEN")
})

test("wrong status is 409 INVALID_TRANSITION, wrong role is 403 TRANSITION_FORBIDDEN", () => {
  assert.equal(code(() => plan("master", "NEW", "accept")), "INVALID_TRANSITION")
  assert.equal(code(() => plan("master", "DONE", "complete", { acceptance: "ACCEPTED", acceptedByName: "x" })), "INVALID_TRANSITION")
  assert.equal(code(() => plan("other", "ASSIGNED", "accept")), "TRANSITION_FORBIDDEN")
  assert.equal(code(() => plan("master", "NEW", "teleport")), "TRANSITION_FORBIDDEN")
  assert.equal(code(() => plan("head", "NEW", "assign", { assigneeId: "x" }, { departmentId: "d2" })), "TRANSITION_FORBIDDEN")
  assert.equal(code(() => plan("officer", "NEW", "assign", { assigneeId: "x" })), "TRANSITION_FORBIDDEN")
})

test("pause needs a reason; CLARIFICATION resumes like PAUSED", () => {
  assert.equal(code(() => plan("master", "IN_PROGRESS", "pause", { reason: "  " })), "VALIDATION_ERROR")
  assert.equal(plan("head", "IN_PROGRESS", "pause", { reason: "Ждём запчасть" }).eventPayload.reason, "Ждём запчасть")
  assert.deepEqual(plan("master", "IN_PROGRESS", "pause", { reason: "Ждём запчасть", pauseReason: "PARTS" }).eventPayload, {
    reason: "Ждём запчасть",
    pauseReason: "PARTS",
  })
  assert.equal(plan("master", "CLARIFICATION", "resume").toStatus, "IN_PROGRESS")
  assert.equal(plan("master", "PAUSED", "resume").toStatus, "IN_PROGRESS")
})

test("cancel, reject, return and reopen follow the role table", () => {
  assert.equal(plan("tenant", "NEW", "cancel", { reason: "Сам починил" }).toStatus, "CANCELLED")
  assert.equal(plan("tenant", "ASSIGNED", "cancel", { reason: "Сам починил" }).toStatus, "CANCELLED")
  assert.equal(code(() => plan("tenant", "ACCEPTED", "cancel", { reason: "Сам починил" })), "TRANSITION_FORBIDDEN")
  assert.equal(code(() => plan("tenant", "NEW", "cancel", { reason: "x x" }, { authorId: "someone" })), "TRANSITION_FORBIDDEN")
  assert.equal(plan("officer", "NEW", "reject", { reason: "Не по договору" }, { departmentId: "dc" }).toStatus, "REJECTED")
  assert.equal(code(() => plan("master", "NEW", "reject", { reason: "Не по договору" })), "TRANSITION_FORBIDDEN")
  assert.equal(plan("head", "DONE", "return_for_rework", { reason: "Течёт снова" }).toStatus, "RETURNED")
  assert.equal(plan("master", "RETURNED", "start").toStatus, "IN_PROGRESS")
  assert.equal(plan("admin", "CANCELLED", "reopen").toStatus, "NEW")
  assert.equal(code(() => plan("head", "REJECTED", "reopen")), "TRANSITION_FORBIDDEN")
})

// Очередь платных работ показывает договорному отделу чужие заявки, но отклоняет он только свои
// (контракт платформы 1.5, раздел 4; замечание чата 2 к (д)).
test("CONTRACT_OFFICER rejects only own requests, the paid-work queue gives visibility, not the reject", () => {
  const officerRejects = (over: Partial<PlannedRequest>, managed: string[] = []) => {
    const queue: RequestScope = { managedDepartmentIds: managed, narrowEmployees: true, paidWorkQueue: true }
    return code(() => plan("officer", "NEW", "reject", { reason: "Не по договору" }, over, { scope: queue })) ?? "REJECTED"
  }
  assert.equal(officerRejects({ departmentId: "dc" }), "REJECTED", "own department")
  assert.equal(officerRejects({ departmentId: "d1", authorId: "officer" }), "REJECTED", "created by the officer")
  assert.equal(officerRejects({ departmentId: null, assignedToId: "officer" }), "REJECTED", "assigned to the officer")
  assert.equal(officerRejects({ departmentId: "d2" }, ["d2"]), "REJECTED", "department the officer heads or deputises")
  assert.equal(officerRejects({ departmentId: "d1" }), "TRANSITION_FORBIDDEN", "foreign department from the queue")
  assert.equal(officerRejects({ departmentId: null }), "TRANSITION_FORBIDDEN", "no department, not theirs")
  assert.equal(plan("head", "ASSIGNED", "reject", { reason: "Не по договору" }).toStatus, "REJECTED", "head rejects as manager")
})

test("with departments off a Stage 1 employee manages requests as before", () => {
  const lineOne = scope([], false)
  assert.equal(plan("other", "NEW", "assign", { assigneeId: "master" }, { departmentId: null }, { scope: lineOne }).toStatus, "ASSIGNED")
  assert.equal(code(() => plan("other", "NEW", "assign", { assigneeId: "master" }, { departmentId: null }, { scope: scope([], true) })), "TRANSITION_FORBIDDEN")
})

test("transition table covers exactly the contract actions and never targets CLARIFICATION", () => {
  assert.deepEqual(Object.keys(TRANSITIONS).sort(), [
    "accept", "approve", "assign", "cancel", "complete", "decline_approval", "pause", "reject", "reopen", "resume", "return_for_rework", "start", "submit_for_approval",
  ])
  for (const [action, rule] of Object.entries(TRANSITIONS)) {
    assert.ok(rule.from.length > 0, action)
  }
})

test("CONTRACT_OFFICER only decides approvals and rejects, never drives the request", () => {
  const officerActions = Object.entries(TRANSITIONS)
    .filter(([, rule]) => rule.who.includes("approver") || rule.who.includes("contracts"))
    .map(([action]) => action)
    .sort()
  assert.deepEqual(officerActions, ["approve", "decline_approval", "reject"])
  for (const [action, status] of [["accept", "ASSIGNED"], ["start", "ACCEPTED"], ["pause", "IN_PROGRESS"], ["return_for_rework", "DONE"], ["cancel", "NEW"]] as const) {
    assert.equal(code(() => plan("officer", status, action, { reason: "Причина" }, { departmentId: "dc", assignedToId: "master" }, { scope: scope(["dc"]) })), "TRANSITION_FORBIDDEN", action)
  }
})

// Старый маршрут статуса (экран заявок Этапа 1) не обходит машину состояний (замечания чатов 3 и 7).
function legacy(
  role: string,
  status: RequestStatus,
  toStatus: RequestStatus,
  over: { paidWorkStatus?: LegacyStatusCheck["request"]["paidWorkStatus"]; env?: Record<string, string> } = {},
): string | null {
  try {
    assertLegacyStatusAllowed({
      request: { status, paidWorkStatus: over.paidWorkStatus ?? "NOT_REQUIRED" },
      toStatus,
      actor: { role },
      env: over.env ?? {},
    })
    return null
  } catch (error) {
    return `${(error as { status: number }).status} ${(error as { code: string }).code}`
  }
}

test("legacy status: ON_APPROVAL is 409, closed requests are reopened only by ADMIN", () => {
  assert.equal(legacy("ADMIN", "ON_APPROVAL", "IN_PROGRESS"), "409 INVALID_TRANSITION")
  for (const status of ["CANCELLED", "REJECTED"] as const) {
    assert.equal(legacy("ADMIN", status, "NEW"), null)
    for (const role of ["DEPT_HEAD", "EMPLOYEE"]) {
      assert.equal(legacy(role, status, "NEW"), "403 TRANSITION_FORBIDDEN", `${role} ${status}`)
      assert.equal(legacy(role, status, "IN_PROGRESS"), "403 TRANSITION_FORBIDDEN", `${role} ${status}`)
    }
  }
  // Без кабинета сотрудника экран Этапа 1 работает, как раньше.
  assert.equal(legacy("EMPLOYEE", "NEW", "IN_PROGRESS"), null)
  assert.equal(legacy("EMPLOYEE", "IN_PROGRESS", "DONE"), null)
  assert.equal(legacy("EMPLOYEE", "NEW", "REJECTED"), null)
})

test("legacy status with the employee cabinet: EMPLOYEE works there, only ADMIN completes here", () => {
  const env = { UKETRO_FEATURE_EMPLOYEE_CABINET: "true" }
  for (const toStatus of ["IN_PROGRESS", "DONE", "CLARIFICATION", "REJECTED", "NEW"] as const) {
    assert.equal(legacy("EMPLOYEE", "NEW", toStatus, { env }), "403 TRANSITION_FORBIDDEN", toStatus)
  }
  assert.equal(legacy("DEPT_HEAD", "IN_PROGRESS", "DONE", { env }), "403 TRANSITION_FORBIDDEN")
  assert.equal(legacy("DEPT_HEAD", "NEW", "REJECTED", { env }), null)
  assert.equal(legacy("DEPT_HEAD", "NEW", "IN_PROGRESS", { env }), null)
  assert.equal(legacy("ADMIN", "IN_PROGRESS", "DONE", { env }), null)
})

test("legacy status: undecided paid works block work and completion for everyone (ТЗ 3.4.4)", () => {
  const env = { UKETRO_FEATURE_PAID_WORKS: "true" }
  for (const paidWorkStatus of ["PENDING", "AWAITING_PAYMENT"] as const) {
    for (const toStatus of ["IN_PROGRESS", "DONE"] as const) {
      assert.equal(legacy("ADMIN", "NEW", toStatus, { paidWorkStatus, env }), "409 PAID_WORK_NOT_APPROVED")
    }
    assert.equal(legacy("ADMIN", "NEW", "REJECTED", { paidWorkStatus, env }), null)
    // Модуль выключен: маршрут вести некому, заявки работают как в Этапе 1.
    assert.equal(legacy("ADMIN", "NEW", "IN_PROGRESS", { paidWorkStatus }), null)
  }
  for (const paidWorkStatus of ["NOT_REQUIRED", "APPROVED_PAID", "APPROVED_BEFORE_PAYMENT", "DECLINED"] as const) {
    assert.equal(legacy("ADMIN", "NEW", "IN_PROGRESS", { paidWorkStatus, env }), null, paidWorkStatus)
  }
})

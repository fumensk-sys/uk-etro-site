import assert from "node:assert/strict"
import test from "node:test"
import { ApiError } from "../lib/api/errors"
import { availableActions, missingForCompletion, parseActionRequest } from "../lib/employee/actions"
import { createActionHandler, type ActionDeps } from "../lib/employee/actions-route"
import { getStage1Surface } from "../lib/stage1-surface"

const NOW = new Date("2026-10-06T04:20:00Z")
const KEY = "0b4c5f8e-1d2a-4f00-9a3e-7c1d2e3f4a5b"

test("actions follow the platform transition table for the assignee", () => {
  assert.deepEqual(availableActions("ASSIGNED"), ["accept"])
  assert.deepEqual(availableActions("ACCEPTED"), ["start", "pause", "submit_for_approval"])
  assert.deepEqual(availableActions("RETURNED"), ["start"])
  assert.deepEqual(availableActions("IN_PROGRESS"), ["complete", "pause", "submit_for_approval"])
  assert.deepEqual(availableActions("PAUSED"), ["resume"])
  assert.deepEqual(availableActions("CLARIFICATION"), ["resume"])
  for (const status of ["NEW", "ON_APPROVAL", "DONE", "CANCELLED", "REJECTED"]) {
    assert.deepEqual(availableActions(status), [], status)
  }
  // Платные работы ждут решения или оплаты (ТЗ 3.4.3): не начать, не возобновить и не завершить.
  assert.deepEqual(availableActions("ASSIGNED", { paidWorkPending: true }), ["accept"])
  assert.deepEqual(availableActions("ACCEPTED", { paidWorkPending: true }), ["pause", "submit_for_approval"])
  assert.deepEqual(availableActions("IN_PROGRESS", { paidWorkPending: true }), ["pause", "submit_for_approval"])
  assert.deepEqual(availableActions("PAUSED", { paidWorkPending: true }), [])
  assert.deepEqual(availableActions("IN_PROGRESS", { paidWorkPending: false }), ["complete", "pause", "submit_for_approval"])
})

test("pause needs a listed reason; «Другая причина» needs a comment", () => {
  const bad = parseActionRequest({ action: "pause", idempotencyKey: KEY, payload: { reason: "Устал" } }, NOW)
  assert.equal(bad.ok, false)
  const other = parseActionRequest({ action: "pause", idempotencyKey: KEY, payload: { reason: "Другая причина" } }, NOW)
  assert.equal(other.ok, false)
  const ok = parseActionRequest(
    { action: "pause", idempotencyKey: KEY, payload: { reason: "Нужны материалы или запчасти", comment: "смеситель" } },
    NOW,
  )
  assert.ok(ok.ok)
  assert.equal(ok.payload.reason, "Нужны материалы или запчасти: смеситель")
  assert.equal(ok.payload.pauseReason, "Нужны материалы или запчасти")
})

test("complete maps to the platform acceptance fields (ТЗ 3.2.5)", () => {
  const accepted = parseActionRequest(
    { action: "complete", idempotencyKey: KEY, payload: { acceptance: "ACCEPTED", acceptedByName: "Анна Смирнова" } },
    NOW,
  )
  assert.ok(accepted.ok)
  assert.deepEqual(accepted.payload, {
    acceptance: "ACCEPTED",
    acceptedByName: "Анна Смирнова",
    acceptedAt: NOW.toISOString(),
    acceptanceReason: undefined,
    signatureId: undefined,
    comment: undefined,
  })
  const oneWord = parseActionRequest({ action: "complete", idempotencyKey: KEY, payload: { acceptance: "ACCEPTED", acceptedByName: "Анна" } }, NOW)
  assert.equal(oneWord.ok, false)
  const absentNoReason = parseActionRequest({ action: "complete", idempotencyKey: KEY, payload: { acceptance: "ABSENT" } }, NOW)
  assert.equal(absentNoReason.ok, false)
  const refused = parseActionRequest(
    { action: "complete", idempotencyKey: KEY, payload: { acceptance: "REFUSED", acceptanceReason: "Арендатор не согласен с объёмом", acceptedByName: "X Y" } },
    NOW,
  )
  assert.ok(refused.ok)
  assert.equal(refused.payload.acceptedByName, undefined)
  assert.equal(refused.payload.acceptanceReason, "Арендатор не согласен с объёмом")
})

test("unknown actions, extra fields and bad keys are rejected", () => {
  assert.equal(parseActionRequest({ action: "assign", idempotencyKey: KEY, payload: { assigneeId: "me" } }, NOW).ok, false)
  assert.equal(parseActionRequest({ action: "accept", idempotencyKey: KEY, payload: { assigneeId: "me" } }, NOW).ok, false)
  assert.equal(parseActionRequest({ action: "accept", idempotencyKey: "x" }, NOW).ok, false)
  assert.equal(parseActionRequest({ action: "accept" }, NOW).ok, false)
  assert.equal(parseActionRequest(undefined, NOW).ok, false)
})

test("required photos block completion; unfinished uploads do not count", () => {
  const both = { photosBeforeRequired: true, photosAfterRequired: true }
  assert.deepEqual(missingForCompletion(both, { before: 0, after: 1, uploading: 0 }), ["фото до начала работ"])
  assert.deepEqual(missingForCompletion(both, { before: 1, after: 1, uploading: 1 }), ["дождаться загрузки фото"])
  assert.deepEqual(missingForCompletion(both, { before: 1, after: 1, uploading: 0 }), [])
  assert.deepEqual(missingForCompletion(null, { before: 0, after: 0, uploading: 0 }), [])
  // Подпись при приёмке представителем (сценарий приёмки 3).
  assert.deepEqual(missingForCompletion(null, { before: 0, after: 0, uploading: 0 }, { signature: true }), ["подпись принимающего"])
})

test("after a return for rework a new photo «после» is needed for any work type (решение PM 06.11)", () => {
  const after = { photosBeforeRequired: false, photosAfterRequired: true }
  // Прежние фото «после» остаются в отчёте, но нового нет.
  assert.deepEqual(missingForCompletion(after, { before: 0, after: 2, uploading: 0, freshAfter: 0 }), ["новое фото после доработки"])
  assert.deepEqual(missingForCompletion(null, { before: 0, after: 0, uploading: 0, freshAfter: 0 }), ["новое фото после доработки"])
  assert.deepEqual(missingForCompletion(after, { before: 0, after: 3, uploading: 0, freshAfter: 1 }), [])
  assert.deepEqual(missingForCompletion(null, { before: 0, after: 1, uploading: 0, freshAfter: 1 }), [])
  // Не на доработке — правило вида работ, как раньше; «до» по-прежнему по виду работ.
  assert.deepEqual(missingForCompletion(after, { before: 0, after: 0, uploading: 0, freshAfter: null }), ["фото после выполнения"])
  assert.deepEqual(
    missingForCompletion({ photosBeforeRequired: true, photosAfterRequired: true }, { before: 0, after: 1, uploading: 0, freshAfter: 1 }),
    ["фото до начала работ"],
  )
})

test("a signature id is kept only when the work was accepted on site", () => {
  const signed = parseActionRequest(
    { action: "complete", idempotencyKey: KEY, payload: { acceptance: "ACCEPTED", acceptedByName: "Анна Смирнова", signatureId: "sig1" } },
    NOW,
  )
  assert.ok(signed.ok)
  assert.equal(signed.payload.signatureId, "sig1")
  const absent = parseActionRequest(
    { action: "complete", idempotencyKey: KEY, payload: { acceptance: "ABSENT", acceptanceReason: "Офис закрыт, никого нет", signatureId: "sig1" } },
    NOW,
  )
  assert.ok(absent.ok)
  assert.equal(absent.payload.signatureId, undefined)
})

type Call = { id: string; action: string; payload?: Record<string, unknown>; key?: string }

function harness(options: { status?: string; assignee?: string; role?: string; enabled?: boolean; photos?: number; freshAfter?: number | null; fail?: ApiError } = {}) {
  const calls: Call[] = []
  const deps: ActionDeps = {
    isEnabled: () => options.enabled ?? true,
    requireCurrentUser: async () => ({ id: "emp", role: options.role ?? "EMPLOYEE" }),
    findTask: async (id) =>
      id === "r1"
        ? {
            id,
            status: options.status ?? "ASSIGNED",
            assignedToId: options.assignee ?? "emp",
            workType: { photosBeforeRequired: false, photosAfterRequired: true },
          }
        : null,
    countPhotos: async () => ({ before: 0, after: options.photos ?? 0, uploading: 0, freshAfter: options.freshAfter ?? null }),
    transition: async (id, action, _actor, payload, opts) => {
      if (options.fail) throw options.fail
      calls.push({ id, action, payload, key: opts?.idempotencyKey })
      return { request: { id, status: "ACCEPTED", assignedToId: "emp" }, event: { id: "e1", action }, replayed: calls.length > 1 }
    },
    now: () => NOW,
    clientIp: () => "127.0.0.1",
  }
  return { POST: createActionHandler(deps), calls }
}

const post = (body: unknown) =>
  new Request("http://localhost/api/employee/tasks/r1/actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
const ctx = (id = "r1") => ({ params: Promise.resolve({ id }) })

test("assignee action goes to transition() with a namespaced idempotency key", async () => {
  const { POST, calls } = harness()
  const response = await POST(post({ action: "accept", idempotencyKey: KEY }), ctx())
  assert.equal(response.status, 200)
  assert.equal(calls[0].action, "accept")
  assert.equal(calls[0].key, `employee:${KEY}`)
  // Повтор с тем же ключом уходит к платформе с тем же ключом: она вернёт прежний результат.
  const again = await POST(post({ action: "accept", idempotencyKey: KEY }), ctx())
  assert.equal((await again.json()).replayed, true)
  assert.equal(calls[1].key, calls[0].key)
})

test("someone else's task or a missing one is 404; a stranger cannot accept it via the API", async () => {
  const foreign = harness({ assignee: "other" })
  const response = await foreign.POST(post({ action: "accept", idempotencyKey: KEY }), ctx())
  assert.equal(response.status, 404)
  assert.equal(foreign.calls.length, 0)
  assert.equal((await harness().POST(post({ action: "accept", idempotencyKey: KEY }), ctx("nope"))).status, 404)
  assert.equal((await harness({ role: "TENANT" }).POST(post({ action: "accept", idempotencyKey: KEY }), ctx())).status, 404)
  assert.equal((await harness({ enabled: false }).POST(post({ action: "accept", idempotencyKey: KEY }), ctx())).status, 404)
})

test("completion without required photos is blocked before the transition", async () => {
  const body = { action: "complete", idempotencyKey: KEY, payload: { acceptance: "ABSENT", acceptanceReason: "Офис закрыт, никого нет" } }
  const blocked = harness({ status: "IN_PROGRESS" })
  const response = await blocked.POST(post(body), ctx())
  assert.equal(response.status, 422)
  assert.equal((await response.json()).code, "COMPLETION_BLOCKED")
  assert.equal(blocked.calls.length, 0)
  const ready = harness({ status: "IN_PROGRESS", photos: 2 })
  assert.equal((await ready.POST(post(body), ctx())).status, 200)
  assert.equal(ready.calls[0].payload?.acceptance, "ABSENT")
  // После возврата на доработку прежние фото «после» не закрывают завершение.
  const rework = harness({ status: "IN_PROGRESS", photos: 2, freshAfter: 0 })
  const again = await rework.POST(post(body), ctx())
  assert.equal(again.status, 422)
  assert.equal((await again.json()).error, "Чтобы завершить, нужно: новое фото после доработки.")
  assert.equal(rework.calls.length, 0)
  assert.equal((await harness({ status: "IN_PROGRESS", photos: 3, freshAfter: 1 }).POST(post(body), ctx())).status, 200)
})

test("acceptance on site needs a signature; it is bound to this completion by the event key", async () => {
  const accepted = { acceptance: "ACCEPTED", acceptedByName: "Анна Смирнова" }
  const unsigned = harness({ status: "IN_PROGRESS", photos: 1 })
  const response = await unsigned.POST(post({ action: "complete", idempotencyKey: KEY, payload: accepted }), ctx())
  assert.equal(response.status, 422)
  const body = await response.json()
  assert.equal(body.code, "COMPLETION_BLOCKED")
  assert.match(body.error, /^Чтобы завершить, нужно: подпись принимающего\.$/)
  assert.deepEqual(body.details, [{ path: "signature", message: "подпись принимающего" }])
  assert.equal(unsigned.calls.length, 0)

  // Без фото и без подписи — один список того, чего не хватает.
  const nothing = await harness({ status: "IN_PROGRESS" }).POST(post({ action: "complete", idempotencyKey: KEY, payload: accepted }), ctx())
  assert.match((await nothing.json()).error, /фото после выполнения, подпись принимающего/)

  const signed = harness({ status: "IN_PROGRESS", photos: 1 })
  const ok = await signed.POST(post({ action: "complete", idempotencyKey: KEY, payload: { ...accepted, signatureId: "sig1" } }), ctx())
  assert.equal(ok.status, 200)
  assert.equal(signed.calls[0].payload?.signatureId, "sig1")
  assert.equal(signed.calls[0].payload?.completionKey, `employee:${KEY}`)
  assert.equal(signed.calls[0].key, `employee:${KEY}`)
})

test("platform errors keep the platform code and status", async () => {
  const { POST } = harness({ fail: new ApiError(409, "INVALID_TRANSITION", "Нельзя") })
  const response = await POST(post({ action: "accept", idempotencyKey: KEY }), ctx())
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, "INVALID_TRANSITION")
  const invalid = await harness().POST(post({ action: "pause", idempotencyKey: KEY, payload: {} }), ctx())
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).code, "VALIDATION_ERROR")
})

test("the actions API is registered for EMPLOYEE and DEPT_HEAD under the cabinet flag", () => {
  const env = { UKETRO_FEATURE_EMPLOYEE_CABINET: "true" }
  assert.deepEqual(getStage1Surface("/api/employee/tasks/r1/actions", "POST", { env }), {
    kind: "allow",
    requiredRoles: ["EMPLOYEE", "DEPT_HEAD"],
  })
  assert.equal(getStage1Surface("/api/employee/tasks/r1/actions", "GET", { env }).kind, "notFound")
  for (const [path, method] of [
    ["/api/employee/tasks/r1/photos", "POST"],
    ["/api/employee/tasks/r1/photos/p1", "DELETE"],
    ["/api/employee/team/tasks/r1/return", "POST"],
  ] as const) {
    assert.deepEqual(getStage1Surface(path, method, { env }), { kind: "allow", requiredRoles: ["EMPLOYEE", "DEPT_HEAD"] }, path)
    assert.equal(getStage1Surface(path, method, { env: {} }).kind, "notFound", `${path} без флага`)
  }
  assert.equal(getStage1Surface("/api/employee/tasks/r1/photos", "GET", { env }).kind, "notFound")
})

test("opening the card records a separate view and never accepts the task (ТЗ 3.2.2)", async () => {
  const { registerTaskView } = await import("../lib/employee/view")
  const events: Array<{ id: string; action: string }> = []
  await registerTaskView("r1", { id: "emp", role: "EMPLOYEE", departmentId: null }, async (id, _actor, action) => {
    events.push({ id, action })
  })
  assert.deepEqual(events, [{ id: "r1", action: "view" }])
  // Сбой записи просмотра не ломает карточку.
  await registerTaskView("r1", { id: "emp", role: "EMPLOYEE", departmentId: null }, async () => {
    throw new Error("db down")
  })
  // Карточка вызывает только registerTaskView, без transition() и без accept.
  const { readFileSync } = await import("node:fs")
  const card = readFileSync("app/employee/tasks/[id]/page.tsx", "utf8")
  // Просмотр пишется до чтения карточки: строка «Просмотрено» есть уже при первом открытии (ревью чата 7, п. 5).
  const view = card.indexOf("await registerTaskView(id,")
  assert.ok(view > 0 && view < card.indexOf("await getAssignedTask(currentUser.id, id)"))
  assert.doesNotMatch(card, /transition\(/)
  assert.doesNotMatch(card, /"accept"/)
})

test("repeated view is written with skipDuplicates, so Prisma never logs a unique violation", async () => {
  const { recordRequestEvent } = await import("../lib/requests/state-machine")
  const stored = new Set<string>()
  const calls: Array<{ skipDuplicates?: boolean; rows: number }> = []
  const db = {
    request: {
      findUnique: async () => ({
        id: "r1",
        status: "IN_PROGRESS",
        assignedToId: "emp",
        authorId: "a",
        departmentId: null,
        isPlanned: false,
        recurrence: "NONE",
        paidWorkStatus: "NOT_REQUIRED",
        premise: null,
      }),
    },
    requestEvent: {
      findFirst: async () => ({ id: "assign-1" }),
      createMany: async ({ data, skipDuplicates }: { data: Array<{ idempotencyKey: string }>; skipDuplicates?: boolean }) => {
        calls.push({ skipDuplicates, rows: data.length })
        const fresh = data.filter((row) => !stored.has(row.idempotencyKey))
        for (const row of fresh) stored.add(row.idempotencyKey)
        return { count: fresh.length }
      },
      create: async () => {
        throw new Error("view must not use create(): a duplicate key would be logged by Prisma")
      },
    },
  }
  const actor = { id: "emp", role: "EMPLOYEE", departmentId: null }
  const scope = async () => ({ managedDepartmentIds: [], narrowEmployees: true })
  for (let index = 0; index < 3; index += 1) {
    await recordRequestEvent("r1", actor, "view", {}, { db: db as never, loadScope: scope })
  }
  assert.deepEqual([...stored], ["view:assign-1:emp"], "one view per assignment and executor")
  assert.deepEqual(calls, Array(3).fill({ skipDuplicates: true, rows: 1 }))
})

test("action buttons carry stable data-testid for mobile e2e", async () => {
  const { readFileSync } = await import("node:fs")
  const source = readFileSync("components/employee/task-actions.tsx", "utf8")
  assert.match(source, /data-testid=\{`task-action-\$\{primary\}`\}/)
  assert.match(source, /data-testid=\{`task-action-\$\{action\}`\}/)
  assert.match(source, /data-testid="task-action-submit"/)
})

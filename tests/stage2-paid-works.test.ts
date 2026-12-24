import assert from "node:assert/strict"
import test from "node:test"
import { getStage1NavItems } from "../lib/role-policy"
import { getStage1Surface } from "../lib/stage1-surface"
import { createInquiryToRequestHandler, type InquiryForRequest, type NewWorkRequest } from "../lib/inquiries/to-request"
import { ApiError } from "../lib/api/errors"
import { paidWorkGuardError } from "../lib/paid-works/guards"
import { paidWorkDocumentPolicy } from "../lib/paid-works/documents"
import {
  createPaidWorkHandlers,
  type PaidWorkDeps,
  type PaidWorkDocumentInput,
  type PaidWorkRow,
} from "../lib/paid-works/route"
import { canExecutePaidWork, paidWorkForAssignee, PAID_WORK_STATUSES } from "../lib/paid-works/status"
import { availablePaidWorkActions, planPaidWorkAction } from "../lib/paid-works/workflow"

const ON = { UKETRO_FEATURE_PAID_WORKS: "true" }
const NOW = new Date(Date.UTC(2026, 9, 6, 10, 0, 0))

// ===== карточка исполнителя (контракт с чатом 3) =====

test("assignee may execute only when not required, paid or permitted before payment", () => {
  const executable = PAID_WORK_STATUSES.filter(canExecutePaidWork)
  assert.deepEqual(executable, ["NOT_REQUIRED", "APPROVED_PAID", "APPROVED_BEFORE_PAYMENT"])
  assert.equal(paidWorkForAssignee("PENDING", null).canExecute, false)
  assert.equal(paidWorkForAssignee("AWAITING_PAYMENT", null).canExecute, false)
  assert.equal(paidWorkForAssignee("DECLINED", null).canExecute, false)
})

test("assignee view carries decision, date and conditions but no money", () => {
  const view = paidWorkForAssignee("APPROVED_BEFORE_PAYMENT", {
    conditions: "Работы в выходные",
    decidedAt: NOW,
    paidAt: null,
    declineReason: null,
    // Лишние поля не должны попасть в ответ, даже если их передали.
    ...({ amount: "15000.00", paidAmount: "15000.00" } as object),
  })
  assert.deepEqual(view, {
    status: "APPROVED_BEFORE_PAYMENT",
    label: "Разрешено до оплаты",
    canExecute: true,
    isPaid: true,
    decidedAt: NOW.toISOString(),
    conditions: "Работы в выходные",
    declineReason: null,
  })
  assert.doesNotMatch(JSON.stringify(view), /15000/)

  const declined = paidWorkForAssignee("DECLINED", { conditions: "", decidedAt: NOW, paidAt: null, declineReason: "Дорого" })
  assert.equal(declined.declineReason, "Дорого")
  assert.equal(paidWorkForAssignee("PENDING", { conditions: "x", decidedAt: null, paidAt: null, declineReason: null }).decidedAt, null)
})

// ===== API договорного подразделения =====

function harness(role: string | null, status: PaidWorkRow["paidWorkStatus"] = "NOT_REQUIRED", requestStatus = "IN_PROGRESS") {
  const row: PaidWorkRow = {
    requestId: "req-1",
    subject: "Замена розеток",
    paidWorkStatus: status,
    requestStatus,
    externalAddress: "",
    premiseLabel: "Корпус 1, помещение 12",
    assigneeName: "Мастер",
    approval: null,
  }
  const events: Array<Record<string, unknown>> = []
  const commits: Array<Record<string, unknown>> = []
  const decisions: Array<{ outcome: string; reason: string | null; decisionId?: string }> = []
  const documents: PaidWorkDocumentInput[] = []
  let amount: string | null = null
  const deps: PaidWorkDeps = {
    env: ON,
    now: () => NOW,
    requireSameOrigin() {},
    requireUser: async () => (role ? { id: `${role.toLowerCase()}-1`, role } : null),
    listQueue: async (filter) =>
      filter.paidStatuses.includes(row.paidWorkStatus) || filter.requestStatuses.includes(row.requestStatus) ? [row] : [],
    findPaidWork: async (id) => (id === row.requestId ? { ...row } : null),
    async applyChange(_id, expected, change, event, commit) {
      if (expected !== row.paidWorkStatus) return null
      if (change.status) row.paidWorkStatus = change.status
      if (change.amount) amount = change.amount
      row.approval = {
        id: "pw-1",
        basis: change.basis ?? row.approval?.basis ?? "",
        conditions: change.conditions ?? row.approval?.conditions ?? "",
        amount,
        paidAmount: change.paidAmount ?? row.approval?.paidAmount ?? null,
        paidAt: change.paidAt ?? row.approval?.paidAt ?? null,
        permitReason: change.permitReason ?? row.approval?.permitReason ?? null,
        // null снимает прежнюю причину отказа, как в production.ts.
        declineReason: change.declineReason !== undefined ? change.declineReason : (row.approval?.declineReason ?? null),
        decidedAt: change.decidedAt ?? row.approval?.decidedAt ?? null,
        events: [],
      }
      events.push(event)
      commits.push(commit)
      return { eventId: `ev-${events.length}` }
    },
    async onDecision(_id, resolution, _actor, decision) {
      decisions.push({ outcome: resolution === "approve" ? "executable" : "declined", reason: decision.reason, decisionId: decision.decisionId })
      if (row.requestStatus !== "ON_APPROVAL") return null
      row.requestStatus = "ACCEPTED"
      return { status: "ACCEPTED", assignedToId: "master-1", replayed: false }
    },
    async addDocument(input) {
      if (input.requestId !== row.requestId) return null
      documents.push(input)
      return { documentId: `doc-${documents.length}`, replayed: false }
    },
  }
  const outcomes = () => decisions.map(({ outcome, reason }) => ({ outcome, reason }))
  return { api: createPaidWorkHandlers(deps), deps, row, events, commits, decisions, outcomes, documents }
}

const params = { params: Promise.resolve({ requestId: "req-1" }) }
const patch = (body: unknown) =>
  new Request("http://127.0.0.1:3000/api/paid-works/req-1", {
    method: "PATCH",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
    body: JSON.stringify(body),
  })

test("paid work route: require → terms → approve → permit before payment → record payment", async () => {
  const h = harness("CONTRACT_OFFICER")
  const steps: Array<[unknown, string]> = [
    [{ action: "require", basis: "Договор № 12, категория «Электрика»: замена сверх регламента" }, "PENDING"],
    [{ action: "terms", amount: "12 500,50", conditions: "В нерабочее время" }, "PENDING"],
    [{ action: "approve" }, "AWAITING_PAYMENT"],
    [{ action: "permit_before_payment", reason: "Гарантийное письмо арендатора" }, "APPROVED_BEFORE_PAYMENT"],
    [{ action: "record_payment", paidAt: "2026-10-05T09:00:00.000Z", paidAmount: 12500.5 }, "APPROVED_PAID"],
  ]
  for (const [body, expected] of steps) {
    const response = await h.api.PATCH(patch(body), params)
    assert.equal(response.status, 200, JSON.stringify(body))
    assert.equal((await response.json()).paidWork.status, expected)
  }
  assert.deepEqual(
    h.events.map((event) => event.type),
    ["REQUIRED", "TERMS_SET", "APPROVED", "PERMITTED_BEFORE_PAYMENT", "PAYMENT_RECORDED"],
  )
  assert.equal(h.events[1].metadata && (h.events[1].metadata as Record<string, string>).amountTo, "12500.50")
  // Заявка возвращается исполнителю один раз — при разрешении до оплаты, с ключом по событию решения.
  assert.deepEqual(h.outcomes(), [{ outcome: "executable", reason: "Гарантийное письмо арендатора" }])
  assert.equal(h.decisions[0].decisionId, "ev-4")
  // История заявки и журнал пишутся в транзакции решения: каждому действию — своя запись.
  assert.deepEqual(
    h.commits.map((commit) => commit.action),
    ["require", "terms", "approve", "permit_before_payment", "record_payment"],
  )
  assert.equal(h.commits[3].reason, "Гарантийное письмо арендатора")
})

test("approve needs a fixed amount, decline needs a reason and ends the route", async () => {
  const h = harness("ADMIN", "PENDING")
  const noAmount = await h.api.PATCH(patch({ action: "approve" }), params)
  assert.equal((await noAmount.json()).details[0].field, "amount")

  const noReason = await h.api.PATCH(patch({ action: "decline", reason: " " }), params)
  assert.equal(noReason.status, 400)
  // Короче 3 символов отказ не сохраняется: иначе decline_approval платформы не прошёл бы.
  assert.equal((await h.api.PATCH(patch({ action: "decline", reason: "no" }), params)).status, 400)

  const declined = await h.api.PATCH(patch({ action: "decline", reason: "Арендатор отказался" }), params)
  assert.equal((await declined.json()).paidWork.status, "DECLINED")
  assert.deepEqual(h.outcomes(), [{ outcome: "declined", reason: "Арендатор отказался" }])

  const after = await h.api.PATCH(patch({ action: "approve", amount: 100 }), params)
  assert.equal(after.status, 409)
  assert.equal((await after.json()).code, "INVALID_TRANSITION")
})

test("work included in the contract returns to the assignee without approval", async () => {
  const h = harness("CONTRACT_OFFICER", "PENDING")
  const response = await h.api.PATCH(patch({ action: "include", comment: "Входит в договор № 12" }), params)
  assert.equal((await response.json()).paidWork.status, "NOT_REQUIRED")
  assert.deepEqual(h.outcomes(), [{ outcome: "executable", reason: null }])
  assert.equal(h.events[0].type, "INCLUDED")
})

test("payment date cannot be in the future and the amount must be positive", async () => {
  const h = harness("ADMIN", "AWAITING_PAYMENT")
  const future = await h.api.PATCH(patch({ action: "record_payment", paidAt: "2026-12-01T00:00:00Z", paidAmount: 10 }), params)
  assert.equal((await future.json()).details[0].field, "paidAt")
  const negative = await h.api.PATCH(patch({ action: "record_payment", paidAt: "2026-10-01T00:00:00Z", paidAmount: -5 }), params)
  assert.equal(negative.status, 400)
})

test("amounts and paid work actions are closed to assignees, tenants and guests", async () => {
  for (const role of ["EMPLOYEE", "TENANT", "DEPT_HEAD"]) {
    const h = harness(role, "PENDING")
    assert.equal((await h.api.GET(new Request("http://127.0.0.1:3000/api/paid-works"))).status, 403, role)
    assert.equal((await h.api.GET_ONE(new Request("http://127.0.0.1:3000/api/paid-works/req-1"), params)).status, 403, role)
    assert.equal((await h.api.PATCH(patch({ action: "decline", reason: "x" }), params)).status, 403, role)
    assert.equal(h.events.length, 0)
  }
  const guest = harness(null)
  assert.equal((await guest.api.GET(new Request("http://127.0.0.1:3000/api/paid-works"))).status, 401)
})

test("карточка согласования: описание от мастера и заявки приходит договорному отделу", async () => {
  const h = harness("CONTRACT_OFFICER", "PENDING", "ON_APPROVAL")
  h.row.requestDescription = "Нужна отдельная линия 380 В"
  h.row.submission = { comment: "Линия 18 м, автомат 25 А", at: NOW, actor: { id: "m-1", firstName: "Иван", lastName: "Мастер" } }
  const body = (await (await h.api.GET_ONE(new Request("http://127.0.0.1:3000/api/paid-works/req-1"), params)).json()).paidWork
  assert.equal(body.requestDescription, "Нужна отдельная линия 380 В")
  assert.deepEqual(body.submission, { comment: "Линия 18 м, автомат 25 А", at: NOW.toISOString(), actor: { id: "m-1", name: "Иван Мастер" } })
  // Без передачи на согласование поля есть, но пустые: старый клиент их просто не читает.
  h.row.submission = null
  const plain = (await (await h.api.GET_ONE(new Request("http://127.0.0.1:3000/api/paid-works/req-1"), params)).json()).paidWork
  assert.equal(plain.submission, null)
})

test("paid work API is hidden while the module is off, unknown request is 404, race is 409", async () => {
  const off = harness("ADMIN")
  const disabled = createPaidWorkHandlers({ ...off.deps, env: {} })
  assert.equal((await disabled.GET(new Request("http://127.0.0.1:3000/api/paid-works"))).status, 404)

  const h = harness("ADMIN")
  const missing = await h.api.GET_ONE(new Request("http://127.0.0.1:3000/api/paid-works/x"), {
    params: Promise.resolve({ requestId: "x" }),
  })
  assert.equal(missing.status, 404)

  const raced = createPaidWorkHandlers({ ...h.deps, applyChange: async () => null })
  const response = await raced.PATCH(patch({ action: "require", basis: "Договор" }), params)
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, "CONFLICT")
})

test("queue lists requests waiting for a paid work decision", async () => {
  const h = harness("CONTRACT_OFFICER", "AWAITING_PAYMENT")
  const body = await (await h.api.GET(new Request("http://127.0.0.1:3000/api/paid-works"))).json()
  assert.equal(body.items.length, 1)
  assert.equal(body.items[0].canExecute, false)
})

// ===== решение возвращает заявку исполнителю (контракт платформы, раздел 7) =====

test("decisions return the request to the assignee only when work may proceed or is declined", () => {
  assert.deepEqual(planPaidWorkAction("require", "NOT_REQUIRED", "ON_APPROVAL"), { to: "PENDING", resolves: null })
  assert.deepEqual(planPaidWorkAction("approve", "PENDING", "ON_APPROVAL"), { to: "AWAITING_PAYMENT", resolves: null })
  assert.deepEqual(planPaidWorkAction("terms", "AWAITING_PAYMENT", "ON_APPROVAL"), { to: null, resolves: null })
  assert.deepEqual(planPaidWorkAction("permit_before_payment", "AWAITING_PAYMENT", "ON_APPROVAL"), {
    to: "APPROVED_BEFORE_PAYMENT",
    resolves: "approve",
  })
  assert.deepEqual(planPaidWorkAction("record_payment", "AWAITING_PAYMENT", "ON_APPROVAL"), { to: "APPROVED_PAID", resolves: "approve" })
  assert.deepEqual(planPaidWorkAction("record_payment", "APPROVED_BEFORE_PAYMENT", "IN_PROGRESS"), { to: "APPROVED_PAID", resolves: null })
  assert.deepEqual(planPaidWorkAction("include", "PENDING", "NEW"), { to: "NOT_REQUIRED", resolves: "approve" })
  assert.deepEqual(planPaidWorkAction("decline", "AWAITING_PAYMENT", "ON_APPROVAL"), { to: "DECLINED", resolves: "decline_approval" })
  // Запрос исполнителя без открытого маршрута: сразу «входит в договор» или отказ.
  assert.deepEqual(planPaidWorkAction("include", "NOT_REQUIRED", "ON_APPROVAL"), { to: null, resolves: "approve" })
  assert.deepEqual(planPaidWorkAction("decline", "NOT_REQUIRED", "ON_APPROVAL"), { to: "DECLINED", resolves: "decline_approval" })
  assert.deepEqual(planPaidWorkAction("decline", "APPROVED_PAID", "ON_APPROVAL"), { to: null, resolves: "decline_approval" })
  // Вне согласования эти ответы недоступны; повторный круг оплаты не открывается.
  assert.equal(planPaidWorkAction("include", "NOT_REQUIRED", "IN_PROGRESS"), null)
  assert.equal(planPaidWorkAction("decline", "DECLINED", "IN_PROGRESS"), null)
  assert.equal(planPaidWorkAction("require", "APPROVED_PAID", "ON_APPROVAL"), null)
  assert.deepEqual(availablePaidWorkActions("NOT_REQUIRED", "ON_APPROVAL"), ["require", "include", "decline", "comment"])
  assert.deepEqual(availablePaidWorkActions("NOT_REQUIRED", "ACCEPTED"), ["require", "comment"])
})

test("assignee's approval request is in the queue and «included in the contract» returns it in one step", async () => {
  const h = harness("CONTRACT_OFFICER", "NOT_REQUIRED", "ON_APPROVAL")
  const queue = await (await h.api.GET(new Request("http://127.0.0.1:3000/api/paid-works"))).json()
  assert.equal(queue.items.length, 1)
  assert.equal(queue.items[0].awaitingDecision, true)
  assert.equal(queue.items[0].requestStatusLabel, "На согласовании")
  assert.deepEqual(queue.items[0].actions, ["require", "include", "decline", "comment"])

  const response = await h.api.PATCH(patch({ action: "include", comment: "Замена розеток по договору № 12, п. 4" }), params)
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.paidWork.status, "NOT_REQUIRED")
  assert.deepEqual(body.request, { status: "ACCEPTED", assignedToId: "master-1", replayed: false })
  assert.deepEqual(h.outcomes(), [{ outcome: "executable", reason: null }])
  // Заявка ушла исполнителю: из очереди пропала, повторное «входит в договор» недоступно.
  assert.equal((await (await h.api.GET(new Request("http://127.0.0.1:3000/api/paid-works"))).json()).items.length, 0)
  assert.equal((await h.api.PATCH(patch({ action: "include", comment: "ещё раз" }), params)).status, 409)
})

test("refusal of the assignee's request records DECLINED and returns the request with the reason", async () => {
  const h = harness("ADMIN", "NOT_REQUIRED", "ON_APPROVAL")
  const body = await (await h.api.PATCH(patch({ action: "decline", reason: "Работы не нужны: розетки исправны" }), params)).json()
  assert.equal(body.paidWork.status, "DECLINED")
  assert.equal(body.request.status, "ACCEPTED")
  assert.deepEqual(h.outcomes(), [{ outcome: "declined", reason: "Работы не нужны: розетки исправны" }])
  assert.equal(h.row.approval?.declineReason, "Работы не нужны: розетки исправны")
})

test("a new approval request after a finished paid route keeps the previous decision", async () => {
  const h = harness("CONTRACT_OFFICER", "APPROVED_PAID", "ON_APPROVAL")
  const body = await (await h.api.PATCH(patch({ action: "decline", reason: "Сверх согласованного объёма" }), params)).json()
  assert.equal(body.paidWork.status, "APPROVED_PAID")
  assert.equal(h.row.approval?.declineReason, null)
  assert.equal(h.events[0].toStatus, null)
  assert.equal(h.events[0].type, "DECLINED")
  assert.deepEqual(h.outcomes(), [{ outcome: "declined", reason: "Сверх согласованного объёма" }])
})

test("decision on an external request outside approval only records the paid work status", async () => {
  const h = harness("CONTRACT_OFFICER", "AWAITING_PAYMENT", "NEW")
  const body = await (
    await h.api.PATCH(patch({ action: "record_payment", paidAt: "2026-10-05T09:00:00.000Z", paidAmount: "5000" }), params)
  ).json()
  assert.equal(body.paidWork.status, "APPROVED_PAID")
  assert.equal(body.paidWork.canExecute, true)
  assert.equal(body.request, null)
})

test("decision is kept when the request cannot return to the assignee, with a warning to repeat", async () => {
  const h = harness("CONTRACT_OFFICER", "AWAITING_PAYMENT", "ON_APPROVAL")
  const errors: unknown[] = []
  const api = createPaidWorkHandlers({
    ...h.deps,
    onDecision: async () => {
      throw new ApiError(409, "STATE_CONFLICT", "Заявку только что изменил кто-то другой. Обновите страницу.")
    },
    logError: (message, fields) => void errors.push({ message, fields }),
  })
  const response = await api.PATCH(patch({ action: "permit_before_payment", reason: "Гарантийное письмо" }), params)
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.paidWork.status, "APPROVED_BEFORE_PAYMENT")
  assert.match(body.warning, /не вернулась исполнителю/)
  assert.equal(errors.length, 1)
  // Повтор: заявка всё ещё на согласовании, «вернуть исполнителю» и отказ доступны.
  assert.deepEqual(body.paidWork.actions, ["include", "record_payment", "decline", "comment"])
})

test("«requires approval» is not set on a closed request; an open route is still finished there", async () => {
  for (const closed of ["DONE", "REJECTED", "CANCELLED"]) {
    assert.equal(planPaidWorkAction("require", "NOT_REQUIRED", closed), null, closed)
    assert.deepEqual(availablePaidWorkActions("NOT_REQUIRED", closed), ["comment"], closed)
  }
  // Оплата после разрешения приходит и по выполненной заявке.
  assert.deepEqual(planPaidWorkAction("record_payment", "APPROVED_BEFORE_PAYMENT", "DONE"), { to: "APPROVED_PAID", resolves: null })

  const h = harness("CONTRACT_OFFICER", "NOT_REQUIRED", "DONE")
  const response = await h.api.PATCH(patch({ action: "require", basis: "Договор № 12, разовые работы" }), params)
  const body = await response.json()
  assert.equal(response.status, 409)
  assert.equal(body.code, "INVALID_TRANSITION")
  assert.match(body.error, /Заявка закрыта/)
  assert.equal(h.events.length, 0)
})

test("«included in the contract» after an earlier refusal clears the refusal and returns the request", async () => {
  assert.deepEqual(planPaidWorkAction("include", "DECLINED", "ON_APPROVAL"), { to: "NOT_REQUIRED", resolves: "approve" })
  assert.deepEqual(planPaidWorkAction("include", "APPROVED_PAID", "ON_APPROVAL"), { to: null, resolves: "approve" })
  assert.equal(planPaidWorkAction("include", "DECLINED", "IN_PROGRESS"), null)

  const h = harness("ADMIN", "DECLINED", "ON_APPROVAL")
  h.row.approval = {
    id: "pw-1",
    basis: "",
    conditions: "",
    amount: null,
    paidAmount: null,
    paidAt: null,
    permitReason: null,
    declineReason: "Дорого",
    decidedAt: NOW,
    events: [],
  }
  const body = await (await h.api.PATCH(patch({ action: "include", comment: "Входит в договор № 12, п. 4" }), params)).json()
  assert.equal(body.paidWork.status, "NOT_REQUIRED")
  assert.equal(body.paidWork.declineReason, null)
  assert.equal(body.request.status, "ACCEPTED")
  assert.deepEqual(h.outcomes(), [{ outcome: "executable", reason: null }])
  assert.equal(h.events[0].type, "INCLUDED")
  assert.equal(h.events[0].fromStatus, "DECLINED")
  assert.equal(h.events[0].toStatus, "NOT_REQUIRED")
})

test("a decision is written against the approval version it was read with", async () => {
  const h = harness("ADMIN", "PENDING", "IN_PROGRESS")
  const version = new Date(Date.UTC(2026, 9, 6, 9, 30, 0))
  h.row.approval = {
    id: "pw-1",
    basis: "Договор № 12",
    conditions: "",
    amount: null,
    paidAmount: null,
    paidAt: null,
    permitReason: null,
    declineReason: null,
    decidedAt: null,
    updatedAt: version,
    events: [],
  }
  const versions: Array<Date | null | undefined> = []
  const api = createPaidWorkHandlers({
    ...h.deps,
    applyChange: async (...args) => {
      versions.push(args[5])
      return null
    },
  })
  const response = await api.PATCH(patch({ action: "include", comment: "Входит в договор № 12" }), params)
  assert.equal(response.status, 409)
  assert.deepEqual(versions, [version])

  const first = harness("ADMIN", "NOT_REQUIRED", "IN_PROGRESS")
  const firstVersions: Array<Date | null | undefined> = []
  await createPaidWorkHandlers({
    ...first.deps,
    applyChange: async (...args) => {
      firstVersions.push(args[5])
      return null
    },
  }).PATCH(patch({ action: "require", basis: "Договор № 12" }), params)
  assert.deepEqual(firstVersions, [null])
})

test("state machine guards: no approval, refusal, start, resume or completion while the paid route is open", () => {
  for (const action of ["approve", "decline_approval"] as const) {
    assert.equal(paidWorkGuardError(action, "PENDING", ON)?.code, "PAID_WORK_UNDECIDED")
    assert.equal(paidWorkGuardError(action, "AWAITING_PAYMENT", ON)?.status, 409)
    assert.equal(paidWorkGuardError(action, "APPROVED_BEFORE_PAYMENT", ON), null)
    assert.equal(paidWorkGuardError(action, "DECLINED", ON), null)
  }
  // «Требует согласования» на заявке в работе: мастер не завершит её до решения (ТЗ 3.4.4).
  for (const action of ["start", "resume", "complete"] as const) {
    assert.equal(paidWorkGuardError(action, "PENDING", ON)?.code, "PAID_WORK_NOT_APPROVED")
    assert.equal(paidWorkGuardError(action, "AWAITING_PAYMENT", ON)?.code, "PAID_WORK_NOT_APPROVED")
    assert.equal(paidWorkGuardError(action, "NOT_REQUIRED", ON), null)
    assert.equal(paidWorkGuardError(action, "APPROVED_BEFORE_PAYMENT", ON), null)
  }
  for (const action of ["pause", "cancel", "reject", "submit_for_approval"] as const) {
    assert.equal(paidWorkGuardError(action, "PENDING", ON), null, action)
  }
  // Модуль выключен: маршрут вести некому, переходы как в Этапе 1.
  assert.equal(paidWorkGuardError("start", "PENDING", {}), null)
})

// ===== документы: предложение, договор, счёт PDF, оплата (ТЗ 3.4.2–3.4.3) =====

const pdf = () => new File([Buffer.from("%PDF-1.4\n%%EOF\n")], "счёт № 7.pdf", { type: "application/pdf" })
const upload = (fields: Record<string, string | File>, headers: Record<string, string> = {}, requestId = "req-1") => {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.set(key, value)
  return new Request(`http://127.0.0.1:3000/api/paid-works/${requestId}/documents`, {
    method: "POST",
    headers: { origin: "http://127.0.0.1:3000", ...headers },
    body: form,
  })
}

test("officer attaches a document with a retry key; kind and file are required; file errors keep their status", async () => {
  const h = harness("CONTRACT_OFFICER", "PENDING")
  const ok = await h.api.POST_DOCUMENT(upload({ kind: "INVOICE", file: pdf() }, { "idempotency-key": "8f0c-1" }), params)
  assert.equal(ok.status, 201)
  assert.equal((await ok.json()).documentId, "doc-1")
  assert.equal(h.documents[0].kind, "INVOICE")
  assert.equal(h.documents[0].idempotencyKey, "8f0c-1")
  assert.equal(h.documents[0].file.name, "счёт № 7.pdf")

  assert.equal((await (await h.api.POST_DOCUMENT(upload({ kind: "RECEIPT", file: pdf() }), params)).json()).details[0].field, "kind")
  assert.equal((await (await h.api.POST_DOCUMENT(upload({ kind: "INVOICE" }), params)).json()).details[0].field, "file")
  const badKey = await h.api.POST_DOCUMENT(upload({ kind: "INVOICE", file: pdf() }, { "idempotency-key": "bad key!" }), params)
  assert.equal(badKey.status, 400)

  const strict = createPaidWorkHandlers({
    ...h.deps,
    addDocument: async () => {
      throw new ApiError(415, "FILE_TYPE_NOT_ALLOWED", "Допустимые типы файлов: PDF.")
    },
  })
  const rejected = await strict.POST_DOCUMENT(upload({ kind: "INVOICE", file: pdf() }), params)
  assert.equal(rejected.status, 415)
  assert.equal((await rejected.json()).code, "FILE_TYPE_NOT_ALLOWED")

  const missing = await h.api.POST_DOCUMENT(upload({ kind: "INVOICE", file: pdf() }, {}, "x"), {
    params: Promise.resolve({ requestId: "x" }),
  })
  assert.equal(missing.status, 404)
  assert.equal(h.documents.length, 1)
})

test("documents are closed to assignees and tenants and hidden while the module is off", async () => {
  for (const role of ["EMPLOYEE", "DEPT_HEAD", "TENANT"]) {
    const h = harness(role, "PENDING")
    assert.equal((await h.api.POST_DOCUMENT(upload({ kind: "INVOICE", file: pdf() }), params)).status, 403, role)
    assert.equal(h.documents.length, 0)
  }
  const off = harness("ADMIN")
  const disabled = createPaidWorkHandlers({ ...off.deps, env: {} })
  assert.equal((await disabled.POST_DOCUMENT(upload({ kind: "INVOICE", file: pdf() }), params)).status, 404)
})

test("the section shows only requests visible to the officer; the card link follows request access", async () => {
  const h = harness("CONTRACT_OFFICER", "PENDING", "IN_PROGRESS")
  const viewers: unknown[] = []
  const hidden = createPaidWorkHandlers({
    ...h.deps,
    listQueue: async (_filter, viewer) => {
      viewers.push(viewer)
      return []
    },
    findPaidWork: async (_id, viewer, options) => {
      viewers.push(viewer)
      return options?.visibleOnly === false ? { ...h.row } : null
    },
  })
  assert.equal((await (await hidden.GET(new Request("http://127.0.0.1:3000/api/paid-works"))).json()).items.length, 0)
  assert.equal((await hidden.GET_ONE(new Request("http://127.0.0.1:3000/api/paid-works/req-1"), params)).status, 404)
  assert.equal((await hidden.PATCH(patch({ action: "terms", conditions: "Срок — неделя" }), params)).status, 404)
  const document = await hidden.POST_DOCUMENT(upload({ kind: "INVOICE", file: pdf() }), params)
  assert.equal(document.status, 404)
  assert.equal(h.events.length, 0)
  assert.equal(h.documents.length, 0)
  assert.deepEqual(viewers[0], { id: "contract_officer-1", role: "CONTRACT_OFFICER" })

  // Маршрут виден, а карточка заявки — нет: ссылки «Открыть заявку» не будет.
  h.row.canOpenRequest = false
  const row = await (await h.api.GET_ONE(new Request("http://127.0.0.1:3000/api/paid-works/req-1"), params)).json()
  assert.equal(row.paidWork.canOpenRequest, false)
  delete h.row.canOpenRequest
  const own = await (await h.api.GET_ONE(new Request("http://127.0.0.1:3000/api/paid-works/req-1"), params)).json()
  assert.equal(own.paidWork.canOpenRequest, true)
})

test("invoice is PDF only, other documents also accept scans and office files", () => {
  assert.deepEqual(paidWorkDocumentPolicy("INVOICE").mimes, ["application/pdf"])
  assert.ok(paidWorkDocumentPolicy("PAYMENT").mimes.includes("image/jpeg"))
  assert.ok(paidWorkDocumentPolicy("CONTRACT").mimes.includes("application/vnd.openxmlformats-officedocument.wordprocessingml.document"))
})

// ===== рабочая заявка из согласованного обращения (сценарий 6) =====


function toRequestHarness(user: { id: string; role: string } | null, inquiry: Partial<InquiryForRequest> = {}) {
  const current: InquiryForRequest = {
    id: "lead-9",
    number: 9,
    status: "AGREED",
    assigneeId: "emp-1",
    departmentId: null,
    requestId: null,
    premiseId: null,
    scope: "EXTERNAL",
    category: "SECURITY",
    serviceTitle: "Охрана склада",
    name: "Иван",
    organization: "ООО Склад",
    phone: "+73830000000",
    email: null,
    objectAddress: "Новосибирск, Станционная, 1",
    comment: "Пост охраны на ночь",
    ...inquiry,
  }
  const created: NewWorkRequest[] = []
  const handler = createInquiryToRequestHandler({
    env: { UKETRO_FEATURE_INQUIRIES: "true" },
    now: () => NOW,
    requireSameOrigin() {},
    requireUser: async () => user,
    findInquiry: async (id) => (id === current.id ? { ...current } : null),
    async createWorkRequest(input) {
      if (current.requestId) return null
      created.push(input)
      current.requestId = "req-new"
      return { requestId: "req-new" }
    },
  })
  const call = (body: unknown = {}) =>
    handler(
      new Request("http://127.0.0.1:3000/api/inquiries/lead-9/request", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: "lead-9" }) },
    )
  return { call, created, current }
}

test("agreed external inquiry becomes a work request at the object address that needs paid work approval", async () => {
  const h = toRequestHarness({ id: "emp-1", role: "EMPLOYEE" })
  const response = await h.call()
  assert.equal(response.status, 201)
  assert.equal((await response.json()).requestId, "req-new")
  const input = h.created[0]
  assert.equal(input.premiseId, null)
  assert.equal(input.externalAddress, "Новосибирск, Станционная, 1")
  assert.equal(input.type, "SECURITY")
  assert.equal(input.inquiryId, "lead-9")
  assert.ok(input.paidWork, "external service goes the paid work route")
  assert.match(input.description, /№ 9.*Охрана склада/)
  assert.match(input.description, /ООО Склад/)
  assert.equal(input.slaDeadline.getTime(), NOW.getTime() + 72 * 3600 * 1000)

  const again = await h.call()
  assert.equal((await again.json()).code, "REQUEST_EXISTS")
})

test("work request on the territory keeps the premise and needs no paid work approval", async () => {
  const h = toRequestHarness({ id: "admin", role: "ADMIN" }, { scope: "TERRITORY", premiseId: "premise-1", category: "CLEANING" })
  assert.equal((await h.call({ subject: "Генеральная уборка" })).status, 201)
  assert.equal(h.created[0].premiseId, "premise-1")
  assert.equal(h.created[0].externalAddress, "")
  assert.equal(h.created[0].paidWork, null)
  assert.equal(h.created[0].subject, "Генеральная уборка")
})

test("work request needs an agreed inquiry with an address, visible to the actor", async () => {
  assert.equal((await (await toRequestHarness({ id: "admin", role: "ADMIN" }, { status: "PROPOSAL" }).call()).json()).code, "INQUIRY_NOT_AGREED")
  const noAddress = await toRequestHarness({ id: "admin", role: "ADMIN" }, { objectAddress: " " }).call()
  assert.equal((await noAddress.json()).details[0].field, "objectAddress")
  assert.equal((await toRequestHarness({ id: "emp-2", role: "EMPLOYEE" }).call()).status, 404)
  assert.equal((await toRequestHarness({ id: "t", role: "TENANT" }).call()).status, 403)
  assert.equal((await toRequestHarness(null).call()).status, 401)
  const past = await toRequestHarness({ id: "admin", role: "ADMIN" }).call({ slaDeadline: "2026-01-01T00:00:00Z" })
  assert.equal((await past.json()).details[0].field, "slaDeadline")
})

test("paid works surface: hidden without the flag, open only to ADMIN and CONTRACT_OFFICER", () => {
  assert.deepEqual(getStage1Surface("/api/paid-works", "GET", { env: {} }), { kind: "notFound", feature: "paidWorks" })
  const env = { UKETRO_FEATURE_PAID_WORKS: "true", UKETRO_FEATURE_INQUIRIES: "true" }
  const officers = { kind: "allow", requiredRoles: ["ADMIN", "CONTRACT_OFFICER"] }
  assert.deepEqual(getStage1Surface("/api/paid-works/req-1", "PATCH", { env }), officers)
  assert.deepEqual(getStage1Surface("/api/paid-works/req-1/documents", "POST", { env }), officers)
  assert.deepEqual(getStage1Surface("/api/paid-works/req-1/documents", "POST", { env: {} }), { kind: "notFound", feature: "paidWorks" })
  assert.deepEqual(getStage1Surface("/admin/paid-works", "GET", { env }), officers)
  assert.deepEqual(getStage1Surface("/api/inquiries/lead-1/request", "POST", { env }), {
    kind: "allow",
    requiredRoles: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"],
  })
})

// ===== меню модулей чата 2 (TEAM.md, раздел 5, «Меню») =====

test("меню: «Обращения», «Платные работы» и «Услуги» только при флагах модулей и по ролям доступа", () => {
  const hrefs = (role: Parameters<typeof getStage1NavItems>[0], options = {}) =>
    getStage1NavItems(role, options).map((item) => item.href)
  const all = { inquiries: true, services: true, paidWorks: true }

  assert.deepEqual(hrefs("ADMIN", all), [
    "/admin", "/admin/users", "/admin/properties", "/admin/contracts", "/admin/leads", "/admin/inquiries",
    "/admin/requests", "/admin/paid-works", "/admin/reports", "/admin/templates", "/admin/services",
  ])
  assert.deepEqual(hrefs("CONTRACT_OFFICER", all), [
    "/admin", "/admin/properties", "/admin/contracts", "/admin/leads", "/admin/inquiries", "/admin/requests", "/admin/paid-works",
  ])
  assert.deepEqual(hrefs("DEPT_HEAD", all), ["/admin", "/admin/inquiries", "/admin/requests"])
  assert.deepEqual(hrefs("EMPLOYEE", { ...all, employeeCabinet: true }), ["/admin", "/admin/inquiries", "/admin/requests", "/employee"])
  assert.deepEqual(hrefs("TENANT", all), ["/dashboard", "/dashboard/contracts", "/dashboard/requests"])
  // Флаги выключены — меню Этапа 1 без изменений.
  for (const role of ["ADMIN", "CONTRACT_OFFICER", "EMPLOYEE"] as const) {
    assert.deepEqual(hrefs(role), hrefs(role, {}))
    assert.equal(hrefs(role).some((href) => /inquiries|paid-works|services/.test(href)), false, role)
  }
  // Пункт меню ведёт туда же, куда пускает поверхность модуля.
  const env = { UKETRO_FEATURE_INQUIRIES: "true", UKETRO_FEATURE_SERVICES: "true", UKETRO_FEATURE_PAID_WORKS: "true" }
  for (const [href, roles] of [
    ["/admin/inquiries", ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"]],
    ["/admin/paid-works", ["ADMIN", "CONTRACT_OFFICER"]],
    ["/admin/services", ["ADMIN"]],
  ] as const) {
    const decision = getStage1Surface(href, "GET", { env })
    assert.equal(decision.kind, "allow", href)
    assert.deepEqual([...(decision as { requiredRoles: string[] }).requiredRoles].sort(), [...roles].sort(), href)
  }
})

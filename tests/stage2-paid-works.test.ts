import assert from "node:assert/strict"
import test from "node:test"
import { getStage1Surface } from "../lib/stage1-surface"
import { createInquiryToRequestHandler, type InquiryForRequest, type NewWorkRequest } from "../lib/inquiries/to-request"
import { createPaidWorkHandlers, type PaidWorkDeps, type PaidWorkRow } from "../lib/paid-works/route"
import { canExecutePaidWork, paidWorkForAssignee, PAID_WORK_STATUSES } from "../lib/paid-works/status"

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

function harness(role: string | null, status: PaidWorkRow["paidWorkStatus"] = "NOT_REQUIRED") {
  const row: PaidWorkRow = {
    requestId: "req-1",
    subject: "Замена розеток",
    paidWorkStatus: status,
    externalAddress: "",
    premiseLabel: "Корпус 1, помещение 12",
    assigneeName: "Мастер",
    approval: null,
  }
  const events: Array<Record<string, unknown>> = []
  const decisions: Array<{ outcome: string; reason: string | null }> = []
  let amount: string | null = null
  const deps: PaidWorkDeps = {
    env: ON,
    now: () => NOW,
    requireSameOrigin() {},
    requireUser: async () => (role ? { id: `${role.toLowerCase()}-1`, role } : null),
    listQueue: async (statuses) => (statuses.includes(row.paidWorkStatus) ? [row] : []),
    findPaidWork: async (id) => (id === row.requestId ? { ...row } : null),
    async applyChange(_id, expected, change, event) {
      if (expected !== row.paidWorkStatus) return false
      if (change.status) row.paidWorkStatus = change.status
      if (change.amount) amount = change.amount
      row.approval = {
        id: "pw-1",
        basis: change.basis ?? row.approval?.basis ?? "",
        conditions: change.conditions ?? row.approval?.conditions ?? "",
        amount,
        paidAmount: change.paidAmount ?? null,
        paidAt: change.paidAt ?? null,
        permitReason: change.permitReason ?? null,
        declineReason: change.declineReason ?? null,
        decidedAt: change.decidedAt ?? null,
        events: [],
      }
      events.push(event)
      return true
    },
    async onDecision(_id, outcome, _actor, reason) {
      decisions.push({ outcome, reason })
    },
    audit: async () => {},
  }
  return { api: createPaidWorkHandlers(deps), deps, row, events, decisions }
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
  // Заявка возвращается исполнителю один раз — при разрешении до оплаты.
  assert.deepEqual(h.decisions, [{ outcome: "executable", reason: null }])
})

test("approve needs a fixed amount, decline needs a reason and ends the route", async () => {
  const h = harness("ADMIN", "PENDING")
  const noAmount = await h.api.PATCH(patch({ action: "approve" }), params)
  assert.equal((await noAmount.json()).details[0].field, "amount")

  const noReason = await h.api.PATCH(patch({ action: "decline", reason: " " }), params)
  assert.equal(noReason.status, 400)

  const declined = await h.api.PATCH(patch({ action: "decline", reason: "Арендатор отказался" }), params)
  assert.equal((await declined.json()).paidWork.status, "DECLINED")
  assert.deepEqual(h.decisions, [{ outcome: "declined", reason: "Арендатор отказался" }])

  const after = await h.api.PATCH(patch({ action: "approve", amount: 100 }), params)
  assert.equal(after.status, 409)
  assert.equal((await after.json()).code, "INVALID_TRANSITION")
})

test("work included in the contract returns to the assignee without approval", async () => {
  const h = harness("CONTRACT_OFFICER", "PENDING")
  const response = await h.api.PATCH(patch({ action: "include", comment: "Входит в договор № 12" }), params)
  assert.equal((await response.json()).paidWork.status, "NOT_REQUIRED")
  assert.deepEqual(h.decisions, [{ outcome: "executable", reason: null }])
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

test("paid work API is hidden while the module is off, unknown request is 404, race is 409", async () => {
  const off = harness("ADMIN")
  const disabled = createPaidWorkHandlers({ ...off.deps, env: {} })
  assert.equal((await disabled.GET(new Request("http://127.0.0.1:3000/api/paid-works"))).status, 404)

  const h = harness("ADMIN")
  const missing = await h.api.GET_ONE(new Request("http://127.0.0.1:3000/api/paid-works/x"), {
    params: Promise.resolve({ requestId: "x" }),
  })
  assert.equal(missing.status, 404)

  const raced = createPaidWorkHandlers({ ...h.deps, applyChange: async () => false })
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
  assert.deepEqual(getStage1Surface("/admin/paid-works", "GET", { env }), officers)
  assert.deepEqual(getStage1Surface("/api/inquiries/lead-1/request", "POST", { env }), {
    kind: "allow",
    requiredRoles: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"],
  })
})

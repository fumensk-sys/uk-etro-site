import assert from "node:assert/strict"
import test from "node:test"
import type { Prisma } from "@prisma/client"
import { canViewInquiry, inquiryAccessWhere } from "../lib/inquiries/access"
import type { CreatedInquiry, NewInquiry } from "../lib/inquiries/create"
import { createFormTokens } from "../lib/inquiries/form-token"
import { createInquiryHandlers, type InquiryHandlersDeps } from "../lib/inquiries/route"
import { routeInquiry, type RoutingRuleCandidate } from "../lib/inquiries/routing"
import { formatServicePrice } from "../lib/services/labels"
import { showcaseSections, type PublicServiceOffer } from "../lib/services/public"

const ON = { UKETRO_FEATURE_INQUIRIES: "true" }
const SECRET = Buffer.alloc(32, 7)
const T0 = Date.UTC(2026, 9, 6, 10, 0, 0)

function tokensAt(clock: { now: number }) {
  return createFormTokens({ secret: SECRET, now: () => clock.now, random: (size) => Buffer.alloc(size, 1) })
}

// ===== токен формы =====

test("form token passes after the minimum fill time and rejects fast, stale and forged tokens", () => {
  const clock = { now: T0 }
  const tokens = tokensAt(clock)
  const token = tokens.issue()

  clock.now = T0 + 1_000
  assert.deepEqual(tokens.verify(token), { ok: false, reason: "too-fast" })
  clock.now = T0 + 5_000
  assert.equal(tokens.verify(token).ok, true)
  clock.now = T0 + 25 * 60 * 60 * 1000
  assert.deepEqual(tokens.verify(token), { ok: false, reason: "expired" })

  clock.now = T0 + 5_000
  const forged = token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA")
  assert.deepEqual(tokens.verify(forged), { ok: false, reason: "signature" })
  assert.deepEqual(tokens.verify("garbage"), { ok: false, reason: "malformed" })
  assert.deepEqual(tokens.verify(undefined), { ok: false, reason: "malformed" })

  const other = createFormTokens({ secret: Buffer.alloc(32, 9), now: () => clock.now })
  assert.deepEqual(other.verify(token), { ok: false, reason: "signature" })
})

// ===== маршрутизация =====

function rule(partial: Partial<RoutingRuleCandidate> & { id: string }): RoutingRuleCandidate {
  return {
    source: null,
    serviceOfferId: null,
    category: null,
    scope: null,
    departmentId: null,
    assigneeId: null,
    isActive: true,
    createdAt: new Date(T0),
    assigneeEligible: true,
    departmentEligible: true,
    ...partial,
  }
}

const facts = { source: "SERVICE" as const, serviceOfferId: "offer-1", category: "CLEANING" as const, scope: "TERRITORY" as const }

test("routing prefers the service rule over category and general rules", () => {
  const rules = [
    rule({ id: "general", departmentId: "dept-general" }),
    rule({ id: "category", category: "CLEANING", departmentId: "dept-cleaning" }),
    rule({ id: "offer", serviceOfferId: "offer-1", departmentId: "dept-offer", assigneeId: "user-1" }),
  ]
  assert.deepEqual(routeInquiry(rules, facts), { routingRuleId: "offer", departmentId: "dept-offer", assigneeId: "user-1" })
  assert.equal(routeInquiry(rules, { ...facts, serviceOfferId: null })?.routingRuleId, "category")
  assert.equal(routeInquiry(rules, { ...facts, serviceOfferId: null, category: "SECURITY" })?.routingRuleId, "general")
})

test("routing skips inactive rules, drops ineligible assignees and returns null without a target", () => {
  assert.equal(routeInquiry([rule({ id: "off", isActive: false, departmentId: "d" })], facts), null)
  assert.deepEqual(
    routeInquiry([rule({ id: "r", departmentId: "d", assigneeId: "gone", assigneeEligible: false })], facts),
    { routingRuleId: "r", departmentId: "d", assigneeId: null },
  )
  assert.equal(routeInquiry([rule({ id: "empty", assigneeId: "gone", assigneeEligible: false })], facts), null)
  assert.equal(routeInquiry([rule({ id: "mismatch", scope: "EXTERNAL", departmentId: "d" })], facts), null)
})

test("routing breaks ties by the older rule", () => {
  const rules = [
    rule({ id: "newer", category: "CLEANING", departmentId: "d2", createdAt: new Date(T0 + 1000) }),
    rule({ id: "older", category: "CLEANING", departmentId: "d1", createdAt: new Date(T0) }),
  ]
  assert.equal(routeInquiry(rules, facts)?.routingRuleId, "older")
})

// ===== права =====

test("inquiry access: admin sees all, employee only assigned, tenant and visitors nothing", () => {
  assert.deepEqual(inquiryAccessWhere({ id: "a", role: "ADMIN" }), {})
  assert.deepEqual(inquiryAccessWhere({ id: "e", role: "EMPLOYEE" }), { assigneeId: "e" })
  assert.equal(inquiryAccessWhere({ id: "t", role: "TENANT" }), null)
  assert.deepEqual(inquiryAccessWhere({ id: "c", role: "CONTRACT_OFFICER", departmentId: "d" }), {
    OR: [{ assigneeId: "c" }, { departmentId: "d" }],
  })

  const foreign = { assigneeId: "someone", departmentId: "other" }
  assert.equal(canViewInquiry({ id: "e", role: "EMPLOYEE" }, foreign), false)
  assert.equal(canViewInquiry({ id: "t", role: "TENANT" }, { assigneeId: "t", departmentId: null }), false)
  assert.equal(canViewInquiry({ id: "h", role: "DEPT_HEAD", managedDepartmentIds: ["other"] }, foreign), true)
})

// ===== обработчики API =====

type Harness = {
  deps: InquiryHandlersDeps
  clock: { now: number }
  created: NewInquiry[]
  claimed: string[]
  limited: Set<string>
  after: Array<() => Promise<void>>
  listWhere: Prisma.LeadWhereInput[]
}

function harness(overrides: Partial<InquiryHandlersDeps> = {}): Harness {
  const clock = { now: T0 }
  const created: NewInquiry[] = []
  const claimed: string[] = []
  const limited = new Set<string>()
  const after: Array<() => Promise<void>> = []
  const listWhere: Prisma.LeadWhereInput[] = []
  const deps: InquiryHandlersDeps = {
    env: ON,
    now: () => new Date(clock.now),
    log: { warn() {}, error() {} },
    formTokens: tokensAt(clock),
    requireSameOrigin() {},
    clientAddress: () => "203.0.113.5",
    async consumeLimit({ scope }) {
      return { allowed: !limited.has(scope), retryAfterSeconds: 60 }
    },
    async claimFormToken({ nonce }) {
      if (claimed.includes(nonce)) return false
      claimed.push(nonce)
      return true
    },
    async findActiveOffer(id) {
      return id === "offer-ext" ? { id, title: "Охрана склада", category: "SECURITY", scope: "EXTERNAL" } : null
    },
    async createInquiry(input) {
      created.push(input)
      const result: CreatedInquiry = {
        id: `lead-${created.length}`,
        number: 40 + created.length,
        createdAt: new Date(clock.now),
        status: "NEW",
        departmentId: null,
        assigneeId: null,
      } as CreatedInquiry
      return result
    },
    async writeAudit() {},
    afterResponse(task) {
      after.push(task)
    },
    async publishCreated() {},
    async confirmToApplicant() {},
    mailEnabled: () => true,
    async requireUser() {
      return null
    },
    async listInquiries(where) {
      listWhere.push(where)
      return { items: [], total: 0 }
    },
    async findInquiry() {
      return null
    },
    ...overrides,
  }
  return { deps, clock, created, claimed, limited, after, listWhere }
}

function post(fields: Record<string, unknown>) {
  return new Request("http://127.0.0.1:3000/api/inquiries", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
    body: JSON.stringify(fields),
  })
}

function validForm(h: Harness, extra: Record<string, unknown> = {}) {
  const formToken = h.deps.formTokens.issue()
  h.clock.now += 10_000
  return {
    formToken,
    category: "CLEANING",
    name: "Иван",
    phone: "+7 (383) 000-00-00",
    email: "ivan@example.org",
    comment: "Уборка офиса",
    consent: true,
    ...extra,
  }
}

test("public inquiry is created without a contract and answers with its number", async () => {
  const h = harness()
  const response = await createInquiryHandlers(h.deps).POST(post(validForm(h)))
  assert.equal(response.status, 201)
  const body = await response.json()
  assert.equal(body.number, 41)
  assert.equal(body.confirmationEmail, true)
  assert.equal(h.created.length, 1)
  assert.equal(h.created[0].source, "SERVICE")
  assert.equal(h.created[0].category, "CLEANING")
  assert.equal(h.created[0].premiseId, null)
  assert.equal(h.after.length, 1, "confirmation is sent after the response")
})

test("public inquiry rejects honeypot, fast submission and reused token", async () => {
  const h = harness()
  const handlers = createInquiryHandlers(h.deps)

  const trap = await handlers.POST(post(validForm(h, { website: "http://spam" })))
  assert.equal(trap.status, 400)
  assert.equal((await trap.json()).code, "SPAM_SUSPECTED")

  const fastForm = validForm(h)
  const fast = await handlers.POST(post({ ...fastForm, formToken: h.deps.formTokens.issue() }))
  assert.equal((await fast.json()).code, "FORM_TOO_FAST")

  const form = validForm(h)
  assert.equal((await handlers.POST(post(form))).status, 201)
  const again = await handlers.POST(post(form))
  assert.equal(again.status, 409)
  assert.equal(h.created.length, 1)
})

test("public inquiry requires consent, an address for external services and no files", async () => {
  const h = harness()
  const handlers = createInquiryHandlers(h.deps)

  const noConsent = await handlers.POST(post(validForm(h, { consent: false })))
  assert.equal(noConsent.status, 400)
  assert.equal((await noConsent.json()).code, "VALIDATION_ERROR")

  const external = await handlers.POST(post(validForm(h, { category: undefined, serviceOfferId: "offer-ext" })))
  assert.equal(external.status, 400)
  assert.equal((await external.json()).details[0].field, "objectAddress")

  const withAddress = await handlers.POST(
    post(validForm(h, { category: undefined, serviceOfferId: "offer-ext", objectAddress: "Новосибирск, Станционная, 1" })),
  )
  assert.equal(withAddress.status, 201)
  assert.equal(h.created.at(-1)?.scope, "EXTERNAL")
  assert.equal(h.created.at(-1)?.serviceTitle, "Охрана склада")

  const files = new FormData()
  files.set("phone", "+73830000000")
  files.set("file", new Blob(["x"]), "a.txt")
  const multipart = await handlers.POST(
    new Request("http://127.0.0.1:3000/api/inquiries", { method: "POST", body: files }),
  )
  assert.equal((await multipart.json()).code, "ATTACHMENTS_NOT_SUPPORTED")
})

test("public inquiry is rate limited per address", async () => {
  const h = harness({
    async consumeLimit() {
      return { allowed: false, retryAfterSeconds: 120 }
    },
  })
  const response = await createInquiryHandlers(h.deps).POST(post(validForm(h)))
  assert.equal(response.status, 429)
  assert.equal(response.headers.get("retry-after"), "120")
  assert.equal(h.created.length, 0)
})

test("inquiry API is hidden while the module is off", async () => {
  const h = harness({ env: {} })
  const handlers = createInquiryHandlers(h.deps)
  assert.equal((await handlers.GET_FORM_TOKEN()).status, 404)
  assert.equal((await handlers.POST(post(validForm(h)))).status, 404)
  assert.equal(h.created.length, 0)
})

test("inquiry list requires staff and narrows employees to assigned inquiries", async () => {
  const anonymous = harness()
  const list = new Request("http://127.0.0.1:3000/api/inquiries")
  assert.equal((await createInquiryHandlers(anonymous.deps).GET(list)).status, 401)

  const tenant = harness({ requireUser: async () => ({ id: "t", role: "TENANT" }) })
  assert.equal((await createInquiryHandlers(tenant.deps).GET(list)).status, 403)
  const card = await createInquiryHandlers(tenant.deps).GET_ONE(list, { params: Promise.resolve({ id: "lead-1" }) })
  assert.equal(card.status, 403)

  const employee = harness({ requireUser: async () => ({ id: "e", role: "EMPLOYEE" }) })
  assert.equal((await createInquiryHandlers(employee.deps).GET(list)).status, 200)
  assert.deepEqual(employee.listWhere[0], { AND: [{ assigneeId: "e" }] })
  const missing = await createInquiryHandlers(employee.deps).GET_ONE(list, { params: Promise.resolve({ id: "x" }) })
  assert.equal(missing.status, 404)
})

// ===== витрина =====

test("service price falls back to «по запросу»", () => {
  assert.equal(formatServicePrice({ priceKind: "ON_REQUEST", priceAmount: "100", priceUnit: "" }), "По запросу")
  assert.equal(formatServicePrice({ priceKind: "FIXED", priceAmount: null, priceUnit: "" }), "По запросу")
  assert.match(formatServicePrice({ priceKind: "FROM", priceAmount: "1500", priceUnit: "за час" }), /^от 1\s500 ₽ за час$/)
})

test("showcase always lists the four directions of ТЗ 3.1.1 and «other» only when filled", () => {
  const offer = { id: "o", category: "OTHER" } as PublicServiceOffer
  assert.deepEqual(
    showcaseSections([]).map((section) => section.category),
    ["CLEANING", "SECURITY", "INTERNET", "ENGINEERING"],
  )
  assert.equal(showcaseSections([offer]).at(-1)?.category, "OTHER")
})

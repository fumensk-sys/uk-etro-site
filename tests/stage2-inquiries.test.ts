import assert from "node:assert/strict"
import test from "node:test"
import type { Prisma } from "@prisma/client"
import { canViewInquiry, inquiryAccessWhere } from "../lib/inquiries/access"
import { consumeWindowLimit } from "../lib/inquiries/antispam"
import type { CreatedInquiry, NewInquiry } from "../lib/inquiries/create"
import { INQUIRY_TOKEN_FIELD, INQUIRY_TOKEN_HEADER } from "../lib/inquiries/form-fields"
import { createFormTokens } from "../lib/inquiries/form-token"
import { getStage1Surface } from "../lib/stage1-surface"
import { createLeadHandlers, type LeadRow } from "../lib/leads-route"
import { createInquiryHandlers, type InquiryHandlersDeps } from "../lib/inquiries/route"
import { routeInquiry, type RoutingRuleCandidate } from "../lib/inquiries/routing"
import type { InquiryDetailRow } from "../lib/inquiries/serializers"
import { createInquiryUpdateHandler, type InquiryState, type InquiryUpdateDeps } from "../lib/inquiries/update-route"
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
  stored: Array<{ inquiryId: string; uploads: Array<{ name: string; mime: string; size: number }> }>
}

function harness(overrides: Partial<InquiryHandlersDeps> = {}): Harness {
  const clock = { now: T0 }
  const created: NewInquiry[] = []
  const claimed: string[] = []
  const limited = new Set<string>()
  const after: Array<() => Promise<void>> = []
  const listWhere: Prisma.LeadWhereInput[] = []
  const stored: Harness["stored"] = []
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
    async storeAttachments(inquiryId, uploads) {
      stored.push({ inquiryId, uploads })
      return uploads.length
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
  return { deps, clock, created, claimed, limited, after, listWhere, stored }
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
    phone: "+7 (383) 210-45-67",
    email: "ivan@example.org",
    comment: "Уборка офиса после ремонта",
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

test("public inquiry requires consent, an address for external services", async () => {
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

})

// ===== вложения публичной формы (ТЗ 3.1.2) =====

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF")
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const HTML = Buffer.from("<!doctype html><script>alert(1)</script>")

type Upload = { name: string; bytes: Buffer; type?: string }

function postFiles(h: Harness, uploads: Upload[], extra: Record<string, unknown> = {}) {
  const form = new FormData()
  for (const [key, value] of Object.entries(validForm(h, extra))) {
    if (value !== undefined) form.set(key, String(value))
  }
  for (const upload of uploads) form.append("attachments", new Blob([new Uint8Array(upload.bytes)], { type: upload.type }), upload.name)
  // Витрина передаёт токен заголовком: для multipart сервер требует его до чтения тела.
  const token = form.get(INQUIRY_TOKEN_FIELD)
  return new Request("http://127.0.0.1:3000/api/inquiries", {
    method: "POST",
    headers: {
      origin: "http://127.0.0.1:3000",
      ...(typeof token === "string" ? { [INQUIRY_TOKEN_HEADER]: token } : {}),
    },
    body: form,
  })
}

test("multipart inquiry stores a valid PDF and JPEG and reports how many files were attached", async () => {
  const h = harness()
  const response = await createInquiryHandlers(h.deps).POST(
    postFiles(h, [
      { name: "смета.pdf", bytes: PDF, type: "application/pdf" },
      { name: "фото.jpg", bytes: JPEG, type: "image/jpeg" },
    ]),
  )
  assert.equal(response.status, 201)
  const body = await response.json()
  assert.equal(body.number, 41)
  assert.equal(body.attachments, 2)
  assert.equal(body.attachmentsFailed, 0)
  assert.equal(h.created.length, 1)
  assert.equal(h.stored.length, 1)
  assert.equal(h.stored[0].inquiryId, "lead-1")
  assert.deepEqual(
    h.stored[0].uploads.map((upload) => [upload.name, upload.mime]),
    [
      ["смета.pdf", "application/pdf"],
      ["фото.jpg", "image/jpeg"],
    ],
  )
})

test("multipart inquiry without files and JSON inquiry behave as before", async () => {
  const h = harness()
  const plain = await createInquiryHandlers(h.deps).POST(postFiles(h, []))
  assert.equal(plain.status, 201)
  assert.equal((await plain.json()).attachments, 0)
  const j = harness()
  const json = await createInquiryHandlers(j.deps).POST(post(validForm(j)))
  assert.equal(json.status, 201)
  assert.equal(h.stored.length + j.stored.length, 0, "no files: nothing is stored")
})

test("attachments are checked by content: SVG, HTML and renamed files are rejected without creating an inquiry", async () => {
  const h = harness()
  const handlers = createInquiryHandlers(h.deps)
  for (const upload of [
    { name: "logo.svg", bytes: SVG, type: "image/svg+xml" },
    { name: "page.html", bytes: HTML, type: "text/html" },
    { name: "disguised.pdf", bytes: SVG, type: "application/pdf" },
    { name: "script.jpg", bytes: HTML, type: "image/jpeg" },
  ]) {
    const response = await handlers.POST(postFiles(h, [upload]))
    assert.equal(response.status, 400, upload.name)
    const body = await response.json()
    assert.equal(body.code, "ATTACHMENT_TYPE_NOT_ALLOWED", upload.name)
    assert.equal(typeof body.error, "string")
    assert.equal(body.details[0].field, "attachments")
  }
  assert.equal(h.created.length, 0)
  assert.equal(h.claimed.length, 0, "the form token is not spent on a rejected file")
})

test("attachment limits: 5 files, 10 MB each, 25 MB in total", async () => {
  const h = harness()
  const handlers = createInquiryHandlers(h.deps)
  const pdf = (name: string, size = PDF.length) => ({ name, bytes: Buffer.concat([PDF, Buffer.alloc(size - PDF.length)]) })

  const six = await handlers.POST(postFiles(h, Array.from({ length: 6 }, (_, index) => pdf(`f${index}.pdf`))))
  assert.equal(six.status, 400)
  assert.equal((await six.json()).code, "VALIDATION_ERROR")

  const big = await handlers.POST(postFiles(h, [pdf("big.pdf", 10 * 1024 * 1024 + 1)]))
  assert.equal(big.status, 400)
  assert.equal((await big.json()).code, "ATTACHMENT_TOO_LARGE")

  const total = await handlers.POST(postFiles(h, Array.from({ length: 3 }, (_, index) => pdf(`t${index}.pdf`, 9 * 1024 * 1024))))
  assert.equal(total.status, 400)
  assert.equal((await total.json()).code, "ATTACHMENT_TOO_LARGE")

  const empty = await handlers.POST(postFiles(h, [{ name: "empty.pdf", bytes: Buffer.alloc(0) }]))
  assert.equal((await empty.json()).code, "VALIDATION_ERROR")

  const edge = await handlers.POST(
    postFiles(h, [pdf("a.pdf", 10 * 1024 * 1024), pdf("b.pdf", 10 * 1024 * 1024), pdf("c.pdf", 5 * 1024 * 1024)]),
  )
  assert.equal(edge.status, 201, "exactly 25 MB and the 10 MB limit are accepted")
  assert.equal(h.created.length, 1)
})

test("multipart inquiry keeps honeypot, token and rate limit checks", async () => {
  const h = harness()
  const handlers = createInquiryHandlers(h.deps)
  const trap = await handlers.POST(postFiles(h, [{ name: "a.pdf", bytes: PDF }], { website: "http://spam" }))
  assert.equal((await trap.json()).code, "SPAM_SUSPECTED")

  const tokenless = postFiles(h, [{ name: "a.pdf", bytes: PDF }], { formToken: undefined })
  assert.equal((await handlers.POST(tokenless)).status, 400)

  const limited = harness({ consumeLimit: async () => ({ allowed: false, retryAfterSeconds: 90 }) })
  const response = await createInquiryHandlers(limited.deps).POST(postFiles(limited, [{ name: "a.pdf", bytes: PDF }]))
  assert.equal(response.status, 429)
  assert.equal(response.headers.get("retry-after"), "90")
  assert.equal(limited.stored.length, 0)
})

test("multipart body is not read when the IP limit, Content-Length or form token is already wrong (п. 5.9)", async () => {
  function spyMultipart(headers: Record<string, string>) {
    const state = { parsed: false }
    const request = {
      method: "POST",
      url: "http://127.0.0.1:3000/api/inquiries",
      headers: new Headers({ origin: "http://127.0.0.1:3000", "content-type": "multipart/form-data; boundary=x", ...headers }),
      async formData() {
        state.parsed = true
        throw new Error("body must not be read")
      },
    } as unknown as Request
    return { request, state }
  }

  const limited = harness({ consumeLimit: async () => ({ allowed: false, retryAfterSeconds: 30 }) })
  const rate = spyMultipart({})
  const rateResponse = await createInquiryHandlers(limited.deps).POST(rate.request)
  assert.equal(rateResponse.status, 429)
  assert.equal(rate.state.parsed, false, "rate limit is checked before formData()")

  const oversized = spyMultipart({ "content-length": String(26 * 1024 * 1024 + 1) })
  const tooLarge = await createInquiryHandlers(harness().deps).POST(oversized.request)
  assert.equal(tooLarge.status, 413)
  assert.equal((await tooLarge.json()).code, "PAYLOAD_TOO_LARGE")
  assert.equal(oversized.state.parsed, false, "Content-Length is checked before formData()")

  const missing = spyMultipart({})
  const noHeader = await createInquiryHandlers(harness().deps).POST(missing.request)
  assert.equal(noHeader.status, 400)
  assert.equal((await noHeader.json()).code, "FORM_EXPIRED")
  assert.equal(missing.state.parsed, false, "multipart requires X-Inquiry-Form-Token before the body")

  const wrong = spyMultipart({ [INQUIRY_TOKEN_HEADER]: "forged.token.value.signature" })
  const forged = await createInquiryHandlers(harness().deps).POST(wrong.request)
  assert.equal(forged.status, 400)
  assert.equal((await forged.json()).code, "FORM_EXPIRED")
  assert.equal(wrong.state.parsed, false, "an invalid header token is rejected before formData()")
})

test("inquiry is still created when storing a file fails, and the answer says so", async () => {
  const h = harness({
    async storeAttachments() {
      throw new Error("disk full")
    },
  })
  const response = await createInquiryHandlers(h.deps).POST(postFiles(h, [{ name: "a.pdf", bytes: PDF }]))
  assert.equal(response.status, 201)
  const body = await response.json()
  assert.equal(body.attachments, 0)
  assert.equal(body.attachmentsFailed, 1)
})

test("inquiry files are served only to staff who can see the inquiry", async () => {
  const { prisma } = await import("../lib/prisma")
  const { createFileHandlers } = await import("../lib/files/files-route")
  const lead = { assigneeId: "emp-1", departmentId: "dep-1" }
  const original = prisma.lead.findUnique
  prisma.lead.findUnique = (async ({ where }: { where: { id: string } }) => (where.id === "lead-1" ? lead : null)) as never
  const file = {
    id: "file-1",
    ownerKind: "inquiry",
    ownerId: "lead-1",
    purpose: "attachment",
    originalName: "смета.pdf",
    mime: "application/pdf",
    size: PDF.length,
    sha256: "x",
    storageKey: "2026/11/x.pdf",
    visibility: "PRIVATE" as const,
    status: "READY" as const,
    uploadedById: null,
    createdAt: new Date(T0),
  }
  type Person = { id: string; role: string; departmentId?: string | null }
  const get = (user: Person | null, found: typeof file | null = file) =>
    createFileHandlers({
      loadActor: async () => (user ? { id: user.id, role: user.role as never, departmentId: user.departmentId ?? null } : null),
      findFile: async () => found,
      readBytes: async () => PDF,
      consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    }).GET(new Request("http://127.0.0.1:3000/api/files/file-1"), { params: Promise.resolve({ id: "file-1" }) })

  try {
    assert.equal((await get(null)).status, 404, "the applicant without a login cannot download")
    assert.equal((await get({ id: "tenant", role: "TENANT" })).status, 404)
    assert.equal((await get({ id: "emp-2", role: "EMPLOYEE" })).status, 404, "an employee of another inquiry")
    assert.equal((await get({ id: "co", role: "CONTRACT_OFFICER", departmentId: "dep-2" })).status, 404)
    assert.equal((await get({ id: "emp-1", role: "EMPLOYEE" }, { ...file, ownerId: "lead-missing" })).status, 404)

    for (const user of [
      { id: "emp-1", role: "EMPLOYEE" },
      { id: "co", role: "CONTRACT_OFFICER", departmentId: "dep-1" },
      { id: "admin", role: "ADMIN" },
    ]) {
      const response = await get(user)
      assert.equal(response.status, 200, user.role)
      assert.equal(response.headers.get("cache-control"), "private, no-store")
      assert.equal(response.headers.get("x-content-type-options"), "nosniff")
    }
  } finally {
    prisma.lead.findUnique = original
  }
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

// ===== обработка обращения сотрудником =====


function updateHarness(user: { id: string; role: string } | null, state: Partial<InquiryState> = {}) {
  const current: InquiryState = {
    id: "lead-1",
    status: "NEW",
    assigneeId: "emp-1",
    departmentId: null,
    counterpartyId: null,
    requestId: null,
    ...state,
  }
  const applied: Array<{ change: Record<string, unknown>; event: Record<string, unknown> }> = []
  const audits: unknown[] = []
  const deps: InquiryUpdateDeps = {
    env: ON,
    requireSameOrigin() {},
    requireUser: async () => user,
    findState: async (id) => (id === current.id ? { ...current } : null),
    async applyChange(_id, expected, change, event) {
      if (expected !== current.status) return false
      applied.push({ change, event })
      Object.assign(current, change)
      return true
    },
    isEligibleAssignee: async (id) => id.startsWith("emp-"),
    isCounterparty: async (id) => id.startsWith("tenant-"),
    requestExists: async (id) => id === "req-1",
    findInquiry: async () =>
      ({
        ...current,
        number: 7,
        source: "SERVICE",
        name: "Иван",
        organization: "",
        phone: "+73830000000",
        email: null,
        objectAddress: "",
        serviceOfferId: null,
        serviceTitle: "Уборка",
        category: "CLEANING",
        scope: "TERRITORY",
        createdAt: new Date(T0),
        updatedAt: new Date(T0),
        comment: null,
        premiseId: null,
        routingRuleId: null,
        consent: true,
        consentVersion: "v1",
        consentAt: null,
        closeReason: null,
        events: [],
      }) as InquiryDetailRow,
    audit: async (entry) => {
      audits.push(entry)
    },
  }
  return { patch: createInquiryUpdateHandler(deps), deps, current, applied, audits }
}

function patch(body: unknown) {
  return new Request("http://127.0.0.1:3000/api/inquiries/lead-1", {
    method: "PATCH",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
    body: JSON.stringify(body),
  })
}

const params = (id = "lead-1") => ({ params: Promise.resolve({ id }) })

test("assigned employee moves an inquiry through ТЗ 3.1.3 statuses with history and audit", async () => {
  const h = updateHarness({ id: "emp-1", role: "EMPLOYEE" })
  const response = await h.patch(patch({ action: "status", status: "IN_PROGRESS", comment: "Позвонил" }), params())
  assert.equal(response.status, 200)
  assert.equal((await response.json()).inquiry.status, "IN_PROGRESS")
  assert.deepEqual(h.applied[0].event, {
    type: "STATUS_CHANGED",
    fromStatus: "NEW",
    toStatus: "IN_PROGRESS",
    comment: "Позвонил",
    actorId: "emp-1",
  })
  assert.equal(h.audits.length, 1)

  const skip = await h.patch(patch({ action: "status", status: "NEW" }), params())
  assert.equal((await skip.json()).code, "INVALID_TRANSITION")

  const noReason = await h.patch(patch({ action: "status", status: "CLOSED" }), params())
  assert.equal((await noReason.json()).details[0].field, "closeReason")

  const closed = await h.patch(patch({ action: "status", status: "CLOSED", closeReason: "Дорого" }), params())
  assert.equal(closed.status, 200)
  assert.equal((h.current as InquiryState & { closeReason?: string }).closeReason, "Дорого")
})

test("legacy PROCESSED leads continue as «в обработке»", async () => {
  const h = updateHarness({ id: "admin", role: "ADMIN" }, { status: "PROCESSED" })
  assert.equal((await h.patch(patch({ action: "status", status: "PROPOSAL" }), params())).status, 200)
  assert.equal(h.applied[0].event.fromStatus, "PROCESSED")
})

test("foreign inquiry is 404 for an employee and any change is 403 for a tenant", async () => {
  const other = updateHarness({ id: "emp-2", role: "EMPLOYEE" })
  assert.equal((await other.patch(patch({ action: "comment", comment: "x" }), params())).status, 404)
  assert.equal(other.applied.length, 0)

  const tenant = updateHarness({ id: "tenant-1", role: "TENANT" })
  assert.equal((await tenant.patch(patch({ action: "comment", comment: "x" }), params())).status, 403)

  const anonymous = updateHarness(null)
  assert.equal((await anonymous.patch(patch({ action: "comment", comment: "x" }), params())).status, 401)

  const missing = updateHarness({ id: "admin", role: "ADMIN" })
  assert.equal((await missing.patch(patch({ action: "comment", comment: "x" }), params("nope"))).status, 404)
})

test("only admin assigns, and only active staff can be assigned", async () => {
  const employee = updateHarness({ id: "emp-1", role: "EMPLOYEE" })
  assert.equal((await employee.patch(patch({ action: "assign", assigneeId: "emp-3" }), params())).status, 403)

  const admin = updateHarness({ id: "admin", role: "ADMIN" })
  const tenant = await admin.patch(patch({ action: "assign", assigneeId: "tenant-1" }), params())
  assert.equal((await tenant.json()).details[0].field, "assigneeId")
  assert.equal((await admin.patch(patch({ action: "assign", assigneeId: "emp-3" }), params())).status, 200)
  assert.equal(admin.current.assigneeId, "emp-3")
  assert.equal(admin.applied[0].event.type, "ASSIGNED")
})

test("inquiry links to a counterparty and a working request, not when closed", async () => {
  const h = updateHarness({ id: "admin", role: "ADMIN" }, { status: "AGREED" })
  const badRequest = await h.patch(patch({ action: "link", requestId: "req-404" }), params())
  assert.equal((await badRequest.json()).details[0].field, "requestId")
  const badTenant = await h.patch(patch({ action: "link", counterpartyId: "emp-1" }), params())
  assert.equal((await badTenant.json()).details[0].field, "counterpartyId")

  const ok = await h.patch(patch({ action: "link", counterpartyId: "tenant-1", requestId: "req-1" }), params())
  assert.equal(ok.status, 200)
  assert.equal(h.current.requestId, "req-1")
  assert.equal(h.applied[0].event.type, "LINKED")

  const closed = updateHarness({ id: "admin", role: "ADMIN" }, { status: "CLOSED" })
  assert.equal((await closed.patch(patch({ action: "link", requestId: "req-1" }), params())).status, 409)
})

test("concurrent change of an inquiry answers 409 and unknown actions 400", async () => {
  const h = updateHarness({ id: "admin", role: "ADMIN" })
  // Карточку прочитали в статусе «Новое», а к записи её уже перевели в работу.
  const findState = async () => ({ ...h.current, status: "NEW" as const })
  h.current.status = "IN_PROGRESS"
  const raced = createInquiryUpdateHandler({ ...h.deps, findState })
  const response = await raced(patch({ action: "status", status: "IN_PROGRESS" }), params())
  assert.equal(response.status, 409)
  assert.equal((await response.json()).code, "CONFLICT")
  assert.equal((await h.patch(patch({ action: "delete" }), params())).status, 400)
})

// ===== старый API лидов Этапа 1 при включённых обращениях =====

function legacyLeads(user: { id: string; role: string }, inquiries: boolean) {
  type Row = LeadRow & { assigneeId: string | null; departmentId: string | null; source: string }
  const base = { status: "NEW" as const, createdAt: new Date(T0), departmentId: null }
  const rows: Row[] = [
    { ...base, id: "mine", name: "Своё", phone: "+70000000001", assigneeId: "emp-1", source: "SERVICE" },
    { ...base, id: "foreign", name: "Чужое", phone: "+70000000002", email: "x@example.org", assigneeId: "emp-2", source: "SERVICE" },
    { ...base, id: "lease", name: "Аренда", phone: "+70000000003", assigneeId: null, source: "LEASE" },
    { ...base, id: "service-new", name: "Витрина", phone: "+70000000004", assigneeId: null, source: "SERVICE" },
  ]
  // Небольшой интерпретатор where для полей, которые использует leadScope.
  const matches = (row: Row, where: Prisma.LeadWhereInput): boolean => {
    if (where.OR) return where.OR.some((part) => matches(row, part))
    if ("assigneeId" in where && row.assigneeId !== where.assigneeId) return false
    if ("departmentId" in where && row.departmentId !== where.departmentId) return false
    const source = where.source as { in?: string[] } | undefined
    if (source?.in && !source.in.includes(row.source)) return false
    const id = where.id as { in?: string[] } | undefined
    if (id?.in && !id.in.includes(row.id)) return false
    return true
  }
  const converted: string[] = []
  const api = createLeadHandlers({
    env: { UKETRO_FEATURE_LEADS: "true", ...(inquiries ? ON : {}) },
    requireSameOrigin() {},
    consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    createLead: async () => ({ id: "new" }),
    appendJournal: async () => {},
    sendMail: async () => {},
    smtpConfigured: false,
    listLeads: async (where) => rows.filter((row) => matches(row, where)),
    findVisibleLead: async (id, where) => rows.find((row) => row.id === id && matches(row, where)) ?? null,
    markProcessed: async () => null,
    async convertLead({ leadId }) {
      converted.push(leadId)
      return { lead: rows.find((row) => row.id === leadId)!, requestId: "req-1" }
    },
    requireUser: async () => user,
    writeAudit: async () => {},
  })
  return { api, converted }
}

const leadsUrl = "http://127.0.0.1:3000/api/leads"

test("with inquiries on, /api/leads (incoming requests with applicant contacts) is closed to employees and department heads, also in CSV", async () => {
  for (const role of ["EMPLOYEE", "DEPT_HEAD", "TENANT"]) {
    const { api } = legacyLeads({ id: `${role}-1`, role }, true)
    assert.equal((await api.GET(new Request(leadsUrl))).status, 403, role)
    assert.equal((await api.GET(new Request(`${leadsUrl}?format=csv`))).status, 403, `${role} csv`)
  }
  const admin = legacyLeads({ id: "admin", role: "ADMIN" }, true)
  assert.equal((await (await admin.api.GET(new Request(leadsUrl))).json()).leads.length, 4)
  assert.equal((await legacyLeads({ id: "co-1", role: "CONTRACT_OFFICER" }, true).api.GET(new Request(leadsUrl))).status, 200)
})

test("converting a lead is closed to employees and department heads; the desk converts", async () => {
  for (const role of ["EMPLOYEE", "DEPT_HEAD"]) {
    const { api, converted } = legacyLeads({ id: `${role}-1`, role }, true)
    const response = await api.POST_CONVERT(
      new Request(`${leadsUrl}/mine/convert`, { method: "POST", body: "{}", headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ id: "mine" }) },
    )
    assert.equal(response.status, 403, role)
    assert.deepEqual(converted, [])
  }
  const { api, converted } = legacyLeads({ id: "admin", role: "ADMIN" }, true)
  const ok = await api.POST_CONVERT(
    new Request(`${leadsUrl}/mine/convert`, { method: "POST", body: "{}", headers: { "content-type": "application/json" } }),
    { params: Promise.resolve({ id: "mine" }) },
  )
  assert.equal(ok.status, 201)
  assert.deepEqual(converted, ["mine"])
})

test("with inquiries off, /api/leads is closed to employees and heads; the contracts desk keeps the Stage 1 list", async () => {
  assert.equal((await legacyLeads({ id: "emp-1", role: "EMPLOYEE" }, false).api.GET(new Request(leadsUrl))).status, 403)
  assert.equal((await legacyLeads({ id: "head-1", role: "DEPT_HEAD" }, false).api.GET(new Request(leadsUrl))).status, 403)
  const officer = legacyLeads({ id: "co-1", role: "CONTRACT_OFFICER" }, false)
  assert.equal((await (await officer.api.GET(new Request(leadsUrl))).json()).leads.length, 4)
})
// ===== поверхность модулей services и inquiries (lib/surface/modules) =====


test("services and inquiries routes are hidden while their flags are off", () => {
  for (const [path, method] of [
    ["/api/inquiries", "POST"],
    ["/api/inquiries/form-token", "GET"],
    ["/api/inquiries/abc", "PATCH"],
    ["/admin/inquiries", "GET"],
  ] as const) {
    assert.deepEqual(getStage1Surface(path, method, { env: {} }), { kind: "notFound", feature: "inquiries" }, path)
  }
  for (const [path, method] of [
    ["/api/services", "POST"],
    ["/admin/services", "GET"],
    ["/services/external", "GET"],
  ] as const) {
    assert.deepEqual(getStage1Surface(path, method, { env: {} }), { kind: "notFound", feature: "services" }, path)
  }
})

test("with flags on: the form is public, inquiries are staff-only, routing rules and services admin-only", () => {
  const env = { UKETRO_FEATURE_INQUIRIES: "true", UKETRO_FEATURE_SERVICES: "true" }
  const staff = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"]
  assert.deepEqual(getStage1Surface("/api/inquiries", "POST", { env }), { kind: "allow" })
  assert.deepEqual(getStage1Surface("/api/inquiries/form-token", "GET", { env }), { kind: "allow" })
  assert.deepEqual(getStage1Surface("/api/inquiries", "GET", { env }), { kind: "allow", requiredRoles: staff })
  assert.deepEqual(getStage1Surface("/api/inquiries/abc", "PATCH", { env }), { kind: "allow", requiredRoles: staff })
  assert.deepEqual(getStage1Surface("/admin/inquiries/abc", "GET", { env }), { kind: "allow", requiredRoles: staff })
  // Точное правило раньше общего /api/inquiries/:id
  assert.deepEqual(getStage1Surface("/api/inquiries/routing-rules", "GET", { env }), { kind: "allow", requiredRoles: ["ADMIN"] })
  assert.deepEqual(getStage1Surface("/api/services/abc", "PATCH", { env }), { kind: "allow", requiredRoles: ["ADMIN"] })
  assert.deepEqual(getStage1Surface("/admin/services", "GET", { env }), { kind: "allow", requiredRoles: ["ADMIN"] })
  // Полное удаление тестового обращения — только ADMIN (задача владельца), остальным 404.
  assert.deepEqual(getStage1Surface("/api/inquiries/abc", "DELETE", { env }), { kind: "allow", requiredRoles: ["ADMIN"] })
})

test("public form: the sixth inquiry from one IP within 15 minutes gets 429, without proxy limits", async () => {
  const buckets = new Map<string, number>()
  const repository = {
    async increment(input: { scope: string; keyHash: string; windowStart: Date }) {
      const key = `${input.scope}:${input.keyHash}:${input.windowStart.toISOString()}`
      const count = (buckets.get(key) ?? 0) + 1
      buckets.set(key, count)
      return count
    },
  }
  let nonce = 0
  const h = harness({
    consumeLimit: (input) => consumeWindowLimit(repository as never, input, new Date(h.clock.now)),
  })
  // Каждый токен формы со своим nonce: повторное предъявление отсекается отдельно (тест выше).
  h.deps.formTokens = createFormTokens({
    secret: SECRET,
    now: () => h.clock.now,
    random: (size) => Buffer.alloc(size, (nonce += 1)),
  })
  const handlers = createInquiryHandlers(h.deps)
  const statuses: number[] = []
  for (let i = 1; i <= 6; i += 1) {
    const response = await handlers.POST(post(validForm(h, { phone: `+7 383 000-00-0${i}`, email: `a${i}@example.org` })))
    statuses.push(response.status)
  }
  assert.deepEqual(statuses, [201, 201, 201, 201, 201, 429])
  assert.equal(h.created.length, 5)
})

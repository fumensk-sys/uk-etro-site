import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { createLeadHandlers } from "../lib/leads-route"
import { sendMailSafe, isSmtpConfigured } from "../lib/mailer"

test("SMTP skip does not create a transport", () => {
  assert.equal(isSmtpConfigured({ NODE_ENV: "test" } as NodeJS.ProcessEnv), false)
})

test("lead POST without SMTP returns under 300ms and never calls delayed transport", async () => {
  let transportCalls = 0
  const api = createLeadHandlers({
    env: { UKETRO_FEATURE_LEADS: "true", APP_BASE_URL: "https://uketro.ru" },
    requireSameOrigin: () => {},
    consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    createLead: async () => ({ id: "l1" }),
    appendJournal: async () => {},
    sendMail: async () => {
      transportCalls += 1
      await new Promise((resolve) => setTimeout(resolve, 5000))
    },
    smtpConfigured: false,
    listLeads: async () => [],
    markProcessed: async () => null,
    requireUser: async () => ({ id: "a", role: "ADMIN" }),
    writeAudit: async () => {},
  })
  const started = Date.now()
  const response = await api.POST(new Request("https://uketro.ru/api/leads", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://uketro.ru" },
    body: JSON.stringify({
      name: "Иван Петров",
      phone: "+7 (913) 482-19-35",
      consent: true,
      comment: "Интересует аренда офисного помещения 80 м²",
    }),
  }))
  const elapsed = Date.now() - started
  assert.equal(response.status, 201)
  assert.ok(elapsed < 300, `elapsed ${elapsed}`)
  assert.equal(transportCalls, 0)
})

test("consent is required and audit has no PII", async () => {
  const audits: Array<Record<string, unknown>> = []
  const api = createLeadHandlers({
    env: { UKETRO_FEATURE_LEADS: "true" },
    requireSameOrigin: () => {},
    consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    createLead: async () => ({ id: "l1" }),
    appendJournal: async () => {},
    sendMail: async () => {},
    smtpConfigured: false,
    listLeads: async () => [],
    markProcessed: async () => null,
    requireUser: async () => ({ id: "a", role: "ADMIN" }),
    writeAudit: async (event) => { audits.push(event) },
  })
  const denied = await api.POST(new Request("https://uketro.ru/api/leads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Иван Петров",
      phone: "+7 (913) 482-19-35",
      comment: "Интересует аренда офиса на длительный срок",
      consent: false,
    }),
  }))
  assert.equal(denied.status, 400)
  const created = await api.POST(new Request("https://uketro.ru/api/leads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "SecretName",
      phone: "+7 (913) 482-19-35",
      comment: "Интересует аренда торгового помещения",
      consent: true,
    }),
  }))
  assert.equal(created.status, 201)
  const payload = JSON.stringify(audits)
  assert.equal(payload.includes("SecretName"), false)
  assert.equal(payload.includes("913"), false)
  assert.equal(audits.some((event) => event.type === "LEAD_CREATED"), true)
})

test("EMPLOYEE cannot mark a lead processed", async () => {
  const api = createLeadHandlers({
    env: { UKETRO_FEATURE_LEADS: "true" },
    requireSameOrigin: () => {},
    consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    createLead: async () => ({ id: "l1" }),
    appendJournal: async () => {},
    sendMail: async () => {},
    smtpConfigured: false,
    listLeads: async () => [{ id: "l1", name: "N", phone: "P", status: "NEW", createdAt: new Date() }],
    markProcessed: async () => { throw new Error("no") },
    requireUser: async () => ({ id: "e", role: "EMPLOYEE" }),
    writeAudit: async () => {},
  })
  const response = await api.PATCH(
    new Request("https://uketro.ru/api/leads/l1", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "PROCESSED" }) }),
    { params: Promise.resolve({ id: "l1" }) },
  )
  assert.equal(response.status, 403)
})

test("property dialog posts leads with a 10s timeout", () => {
  const source = readFileSync(join(process.cwd(), "components/marketing/property-request-dialog.tsx"), "utf8")
  assert.match(source, /\/api\/leads/)
  assert.match(source, /10000/)
  assert.match(source, /siteConfig\.phone/)
})

import assert from "node:assert/strict"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

type ApiEntry = {
  file: string
  methods: string[]
  feature: string
  params?: Record<string, string>
}

const disabledApis: ApiEntry[] = [
  { file: "app/api/contracts/route.ts", methods: ["GET", "POST"], feature: "documents" },
  { file: "app/api/contracts/[id]/route.ts", methods: ["PUT", "DELETE"], feature: "documents", params: { id: "c1" } },
  { file: "app/api/contracts/[id]/documents/route.ts", methods: ["GET"], feature: "documents", params: { id: "c1" } },
  { file: "app/api/documents/[id]/download/route.ts", methods: ["GET"], feature: "documents", params: { id: "d1" } },
  { file: "app/api/documents/upload/route.ts", methods: ["POST"], feature: "documents" },
  { file: "app/api/uploads/[filename]/route.ts", methods: ["GET"], feature: "documents", params: { filename: "guessed.pdf" } },
  { file: "app/api/requests/route.ts", methods: ["GET", "POST"], feature: "helpdesk" },
  { file: "app/api/requests/[id]/route.ts", methods: ["GET", "PATCH"], feature: "helpdesk", params: { id: "r1" } },
  { file: "app/api/requests/[id]/comments/route.ts", methods: ["POST"], feature: "helpdesk", params: { id: "r1" } },
  { file: "app/api/requests/[id]/attachments/route.ts", methods: ["POST"], feature: "helpdesk", params: { id: "r1" } },
  { file: "app/api/requests/[id]/rating/route.ts", methods: ["POST"], feature: "helpdesk", params: { id: "r1" } },
  { file: "app/api/requests/[id]/status/route.ts", methods: ["PATCH"], feature: "helpdesk", params: { id: "r1" } },
  { file: "app/api/request-templates/route.ts", methods: ["GET", "POST"], feature: "helpdesk" },
  { file: "app/api/request-templates/[id]/route.ts", methods: ["PUT", "DELETE"], feature: "helpdesk", params: { id: "t1" } },
  { file: "app/api/buildings/route.ts", methods: ["GET", "POST"], feature: "adminProperties" },
  { file: "app/api/buildings/[id]/route.ts", methods: ["GET", "PUT", "DELETE"], feature: "adminProperties", params: { id: "b1" } },
  { file: "app/api/premises/route.ts", methods: ["POST"], feature: "adminProperties" },
  { file: "app/api/premises/[id]/route.ts", methods: ["PUT", "DELETE"], feature: "adminProperties", params: { id: "p1" } },
  { file: "app/api/premises/[id]/photos/route.ts", methods: ["GET", "POST", "PATCH"], feature: "adminProperties", params: { id: "p1" } },
  { file: "app/api/premises/[id]/photos/[photoId]/route.ts", methods: ["DELETE"], feature: "adminProperties", params: { id: "p1", photoId: "ph1" } },
  { file: "app/api/premises/[id]/meters/route.ts", methods: ["GET", "POST"], feature: "meters", params: { id: "p1" } },
  { file: "app/api/premises/[id]/meters/[readingId]/route.ts", methods: ["DELETE"], feature: "meters", params: { id: "p1", readingId: "m1" } },
  { file: "app/api/admin/reports/route.ts", methods: ["GET"], feature: "reports" },
  { file: "app/api/webhooks/sbis/route.ts", methods: ["POST", "GET"], feature: "webhooks" },
  { file: "app/api/documents/[id]/send/route.ts", methods: ["POST"], feature: "sbis", params: { id: "d1" } },
  { file: "app/api/auth/register/route.ts", methods: ["POST"], feature: "register" },
  { file: "app/api/leads/route.ts", methods: ["GET"], feature: "leads" },
  { file: "app/api/leads/[id]/approve/route.ts", methods: ["PATCH"], feature: "leads", params: { id: "l1" } },
]

const disabledPages = [
  "app/dashboard/contracts/page.tsx",
  "app/dashboard/requests/page.tsx",
  "app/dashboard/requests/new/page.tsx",
  "app/dashboard/requests/[id]/page.tsx",
  "app/dashboard/meters/page.tsx",
  "app/dashboard/notifications/page.tsx",
  "app/dashboard/settings/page.tsx",
  "app/admin/contracts/page.tsx",
  "app/admin/properties/page.tsx",
  "app/admin/properties/[id]/page.tsx",
  "app/admin/requests/page.tsx",
  "app/admin/reports/page.tsx",
  "app/admin/templates/page.tsx",
  "app/admin/settings/page.tsx",
  "app/admin/leads/page.tsx",
  "app/rate-request/page.tsx",
  "app/landlord/page.tsx",
  "app/landlord/layout.tsx",
]

function toImport(rel: string) {
  return "../" + rel.replace(/\\/g, "/")
}

for (const entry of disabledApis) {
  test(`${entry.file} returns FEATURE_DISABLED before any write`, async () => {
    const mod = (await import(toImport(entry.file))) as Record<string, unknown>
    for (const method of entry.methods) {
      const handler = mod[method] as (
        request: Request,
        context: { params: Promise<Record<string, string>> },
      ) => Promise<Response>
      const response = await handler(
        new Request(`https://uketro.ru/${entry.file}`, { method }),
        { params: Promise.resolve(entry.params ?? {}) },
      )
      assert.equal(response.status, 404, `${entry.file} ${method}`)
      assert.deepEqual(await response.json(), {
        error: "FEATURE_DISABLED",
        feature: entry.feature,
      })
    }
  })
}

test("PUT /api/users/me is disabled while GET stays a live handler", async () => {
  const mod = await import("../app/api/users/me/route")
  const put = await mod.PUT(
    new Request("https://uketro.ru/api/users/me", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "A B", email: "a@b.ru", phone: "1" }),
    }),
  )
  assert.equal(put.status, 404)
  assert.deepEqual(await put.json(), {
    error: "FEATURE_DISABLED",
    feature: "tenantSettings",
  })
  assert.equal(typeof mod.GET, "function")
})

for (const file of disabledPages) {
  test(`${file} is a noindex placeholder without mutating controls`, async () => {
    const source = readFileSync(join(root, file), "utf8")
    const mod = (await import(toImport(file))) as {
      default: (props?: { children?: unknown }) => unknown
      metadata?: { robots?: { index?: boolean; follow?: boolean } }
    }
    assert.deepEqual(mod.metadata?.robots, { index: false, follow: false })
    const element = mod.default({ children: createElement("div", null, "nested-secret") })
    const html = renderToStaticMarkup(element as never)
    assert.match(html, /следующего этапа|зарезервирован/i)
    assert.doesNotMatch(html, /<form/i)
    assert.doesNotMatch(html, /<button/i)
    assert.doesNotMatch(html, /nested-secret/)
    assert.doesNotMatch(source, /from \"@\/lib\/prisma\"/)
    assert.doesNotMatch(source, /getCurrentUserFromCookies/)
  })
}

test("feedback stays outside the disabled table", async () => {
  const source = readFileSync(join(root, "tests", "stage1-disabled-routes.test.ts"), "utf8")
  assert.doesNotMatch(source, /app\/api\/feedback\/route/)
})

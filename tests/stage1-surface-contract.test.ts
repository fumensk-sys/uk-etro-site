import assert from "node:assert/strict"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { FeaturePlaceholder } from "../components/stage1/feature-placeholder"
import {
  canOpenPage,
  canRenderStage1Surface,
  getStage1Surface,
} from "../lib/stage1-surface"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const FEATURE_FLAGS = [
  "UKETRO_FEATURE_DOCUMENTS",
  "UKETRO_FEATURE_HELPDESK",
  "UKETRO_FEATURE_ADMIN_PROPERTIES",
  "UKETRO_FEATURE_ADMIN_DOCUMENTS",
  "UKETRO_FEATURE_LEADS",
  "UKETRO_FEATURE_REPORTS",
  "UKETRO_FEATURE_RATINGS",
  "UKETRO_FEATURE_EXCEL_EXPORT",
  "UKETRO_FEATURE_SERVICES",
  "UKETRO_FEATURE_INQUIRIES",
  "UKETRO_FEATURE_EMPLOYEE_CABINET",
  "UKETRO_FEATURE_PAID_WORKS",
  "UKETRO_FEATURE_NOTIFICATIONS",
  "UKETRO_FEATURE_PREMISE_AVAILABILITY",
  "UKETRO_FEATURE_MAIL",
  "UKETRO_FEATURE_INGEST",
  "UKETRO_FEATURE_MIGRATION",
  "UKETRO_FEATURE_DEPARTMENTS",
  "UKETRO_FEATURE_AUDIT",
  "UKETRO_FEATURE_LANDLORD",
  "UKETRO_FEATURE_ONE_C",
  "UKETRO_FEATURE_SBIS",
  "UKETRO_FEATURE_WEBHOOKS",
  "UKETRO_FEATURE_DRAG_AND_DROP",
  "UKETRO_FEATURE_COMPLEX_EMAIL_TEMPLATES",
  "UKETRO_FEATURE_METERS",
  "UKETRO_FEATURE_TENANT_NOTIFICATIONS",
  "UKETRO_FEATURE_TENANT_SETTINGS",
] as const

function decision(pathname: string, method = "GET") {
  return getStage1Surface(pathname, method)
}

test("public marketing and auth pages are allow without roles", () => {
  for (const path of [
    "/",
    "/about",
    "/about/",
    "/contacts",
    "/privacy",
    "/login",
    "/login?next=/dashboard",
    "/forgot-password",
    "/reset-password",
    "/properties",
    "/properties/cms-object-1",
  ]) {
    const result = decision(path)
    assert.equal(result.kind, "allow", path)
    assert.deepEqual(result.requiredRoles ?? [], [])
  }
})

test("stage-1 cabinet pages keep their role policy", () => {
  assert.deepEqual(decision("/dashboard"), {
    kind: "allow",
    requiredRoles: ["TENANT"],
  })
  assert.deepEqual(decision("/admin"), {
    kind: "allow",
    requiredRoles: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"],
  })
  assert.deepEqual(decision("/admin/users"), {
    kind: "allow",
    requiredRoles: ["ADMIN"],
  })
})

function requireAllow(pathname: string, method: string) {
  const result = decision(pathname, method)
  assert.equal(result.kind, "allow", `${method} ${pathname}`)
  if (result.kind !== "allow") {
    throw new Error(`expected allow for ${method} ${pathname}`)
  }
  return result
}

test("approved auth users and feedback APIs stay allow", () => {
  requireAllow("/api/auth/login", "POST")
  requireAllow("/api/auth/logout", "POST")
  requireAllow("/api/auth/password-reset/request", "POST")
  requireAllow("/api/auth/password-reset/confirm", "POST")
  requireAllow("/api/feedback", "POST")
  assert.deepEqual(requireAllow("/api/users", "GET").requiredRoles, ["ADMIN"])
  assert.deepEqual(requireAllow("/api/users", "POST").requiredRoles, ["ADMIN"])
  assert.deepEqual(requireAllow("/api/users/user-1", "PUT").requiredRoles, ["ADMIN"])
  assert.deepEqual(requireAllow("/api/users/me", "GET").requiredRoles, ["TENANT", "ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"])
})

test("known next-stage UI pages are placeholders with required roles", () => {
  assert.deepEqual(decision("/dashboard/contracts"), {
    kind: "placeholder",
    requiredRoles: ["TENANT"],
    capability: "documents",
  })
  assert.deepEqual(decision("/dashboard/requests"), {
    kind: "placeholder",
    requiredRoles: ["TENANT"],
    capability: "helpdesk",
  })
  assert.deepEqual(decision("/dashboard/requests/new"), {
    kind: "placeholder",
    requiredRoles: ["TENANT"],
    capability: "helpdesk",
  })
  assert.deepEqual(decision("/dashboard/meters"), {
    kind: "placeholder",
    requiredRoles: ["TENANT"],
    capability: "meters",
  })
  assert.deepEqual(decision("/dashboard/notifications"), {
    kind: "placeholder",
    requiredRoles: ["TENANT"],
    capability: "tenantNotifications",
  })
  assert.deepEqual(decision("/dashboard/settings"), {
    kind: "placeholder",
    requiredRoles: ["TENANT"],
    capability: "tenantSettings",
  })
  assert.deepEqual(decision("/admin/properties"), {
    kind: "placeholder",
    requiredRoles: ["ADMIN", "CONTRACT_OFFICER"],
    capability: "adminProperties",
  })
  assert.deepEqual(decision("/admin/contracts"), {
    kind: "placeholder",
    requiredRoles: ["ADMIN", "CONTRACT_OFFICER"],
    capability: "adminDocuments",
  })
  assert.deepEqual(decision("/admin/requests"), {
    kind: "placeholder",
    requiredRoles: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"],
    capability: "helpdesk",
  })
  assert.deepEqual(decision("/admin/requests/req-1"), {
    kind: "placeholder",
    requiredRoles: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"],
    capability: "helpdesk",
  })
  assert.deepEqual(decision("/admin/reports"), {
    kind: "placeholder",
    requiredRoles: ["ADMIN"],
    capability: "reports",
  })
  // /admin/settings — не заглушка: правило платформы, включается вместе с notifications.
  assert.deepEqual(decision("/admin/settings"), { kind: "notFound", feature: "notifications" })
  assert.deepEqual(
    getStage1Surface("/admin/settings", "GET", { env: { UKETRO_FEATURE_NOTIFICATIONS: "true" } }),
    { kind: "allow", requiredRoles: ["ADMIN"] },
  )
  assert.deepEqual(decision("/admin/leads"), {
    kind: "placeholder",
    requiredRoles: ["ADMIN", "CONTRACT_OFFICER"],
    capability: "leads",
  })
  assert.deepEqual(decision("/rate-request"), {
    kind: "placeholder",
    requiredRoles: [],
    capability: "ratings",
  })
})

test("landlord is a public noindex placeholder and performs no lookup", () => {
  const result = decision("/landlord/properties")
  assert.equal(result.kind, "placeholder")
  assert.equal(result.capability, "landlord")
  assert.deepEqual(result.requiredRoles ?? [], [])
  assert.equal(canRenderStage1Surface(result, null), true)
})

test("wrong or missing session cannot render tenant or admin placeholders", () => {
  const tenant = decision("/dashboard/contracts")
  const admin = decision("/admin/properties")
  assert.equal(canRenderStage1Surface(tenant, null), false)
  assert.equal(canRenderStage1Surface(tenant, "ADMIN"), false)
  assert.equal(canRenderStage1Surface(tenant, "EMPLOYEE"), false)
  assert.equal(canRenderStage1Surface(tenant, "TENANT"), true)
  assert.equal(canRenderStage1Surface(admin, null), false)
  assert.equal(canRenderStage1Surface(admin, "TENANT"), false)
  assert.equal(canRenderStage1Surface(admin, "EMPLOYEE"), false)
  assert.equal(canRenderStage1Surface(admin, "DEPT_HEAD"), false)
  assert.equal(canRenderStage1Surface(admin, "CONTRACT_OFFICER"), true)
  assert.equal(canRenderStage1Surface(admin, "ADMIN"), true)
})

test("disabled APIs and unknown protected paths are notFound", () => {
  const closed = [
    ["/api/documents/upload", "POST"],
    ["/api/buildings", "GET"],
    ["/api/webhooks/sbis", "POST"],
    ["/api/auth/register", "POST"],
    ["/api/users/me", "PUT"],
    ["/api/unknown", "GET"],
    ["/dashboard/unknown-next-stage", "GET"],
    ["/admin/unknown-next-stage", "GET"],
    ["/register", "GET"],
  ] as const

  for (const [path, method] of closed) {
    const result = decision(path, method)
    assert.equal(result.kind, "notFound", `${method} ${path}`)
    assert.equal(canRenderStage1Surface(result, "ADMIN"), false)
  }
})

test("FeaturePlaceholder is a static next-stage notice without controls", () => {
  const html = renderToStaticMarkup(
    createElement(FeaturePlaceholder, {
      title: "Документы",
      description: "Раздел следующего этапа.",
    }),
  )
  assert.match(html, /Документы/)
  assert.match(html, /Раздел следующего этапа/)
  assert.match(html, /noindex/)
  assert.doesNotMatch(html, /<button/i)
  assert.doesNotMatch(html, /<form/i)
  assert.doesNotMatch(html, /href=/)
})

test("env example lists stage3 flags true and the rest false", () => {
  const envExample = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", ".env.example"),
    "utf8",
  )
  const enabledInStage2 = new Set(["UKETRO_FEATURE_HELPDESK", "UKETRO_FEATURE_ADMIN_PROPERTIES", "UKETRO_FEATURE_ADMIN_DOCUMENTS", "UKETRO_FEATURE_DOCUMENTS", "UKETRO_FEATURE_REPORTS", "UKETRO_FEATURE_RATINGS", "UKETRO_FEATURE_EXCEL_EXPORT", "UKETRO_FEATURE_LEADS"])
  for (const flag of FEATURE_FLAGS) {
    if (enabledInStage2.has(flag)) {
      assert.match(envExample, new RegExp(`^${flag}=true$`, "m"), flag)
      continue
    }
    assert.match(envExample, new RegExp(`^${flag}=false$`, "m"), flag)
    assert.doesNotMatch(envExample, new RegExp(`^${flag}=true$`, "m"))
  }
})

test("helpdesk APIs are allow for cabinet roles", () => {
  assert.equal(decision("/api/requests", "GET").kind, "allow")
  assert.equal(decision("/api/requests", "POST").kind, "allow")
  assert.equal(decision("/api/requests/r1", "GET").kind, "allow")
  assert.equal(decision("/api/requests/r1/attachments/a1", "GET").kind, "allow")
  assert.equal(decision("/api/request-templates", "GET").kind, "allow")
  const templatesGet = decision("/api/request-templates", "GET")
  if (templatesGet.kind !== "notFound") {
    assert.ok(templatesGet.requiredRoles?.includes("TENANT"))
  }
  assert.equal(decision("/api/leads/x/convert", "POST").kind, "allow")
})

test("admin properties APIs are allow for ADMIN", () => {
  assert.equal(decision("/api/admin/properties", "GET").kind, "allow")
  assert.equal(decision("/api/admin/properties", "POST").kind, "allow")
  assert.equal(decision("/api/admin/properties/p1", "PATCH").kind, "allow")
  assert.equal(decision("/api/admin/properties/p1/photos", "POST").kind, "allow")
})

test("tenant document APIs are allow for cabinet roles", () => {
  assert.equal(decision("/api/tenant-documents", "GET").kind, "allow")
  assert.equal(decision("/api/tenant-documents", "POST").kind, "allow")
  assert.equal(decision("/api/tenant-documents/d1/download", "GET").kind, "allow")
})

test("admin reports API is allow for ADMIN", () => {
  assert.equal(decision("/api/admin/reports", "GET").kind, "allow")
})

test("contract and document-replace APIs are allow", () => {
  assert.equal(decision("/api/admin/contracts", "GET").kind, "allow")
  assert.equal(decision("/api/admin/contracts", "POST").kind, "allow")
  assert.equal(decision("/api/admin/contracts/c1", "PATCH").kind, "allow")
  assert.equal(decision("/api/tenant-contracts", "GET").kind, "allow")
  assert.equal(decision("/api/admin/documents/d1/replace", "POST").kind, "allow")
})

test("rating POST opens without login only while ratings is on; other request actions need a session", () => {
  const on = { UKETRO_FEATURE_RATINGS: "true" }
  assert.deepEqual(getStage1Surface("/api/requests/r1/rating", "POST", { env: on }), { kind: "allow" })
  assert.deepEqual(getStage1Surface("/api/requests/r1/rating", "POST", { env: { UKETRO_FEATURE_RATINGS: "false" } }), {
    kind: "notFound",
    feature: "ratings",
  })
  for (const action of ["comments", "attachments", "status"]) {
    const decision = getStage1Surface(`/api/requests/r1/${action}`, "POST", { env: on })
    assert.equal(decision.kind, "allow")
    assert.ok((decision.requiredRoles ?? []).length > 0, action)
  }
})

test("summary tiles link only to sections the role can open", () => {
  const env = {
    UKETRO_FEATURE_HELPDESK: "true",
    UKETRO_FEATURE_ADMIN_PROPERTIES: "true",
    UKETRO_FEATURE_ADMIN_DOCUMENTS: "true",
    UKETRO_FEATURE_REPORTS: "true",
  }
  const sections = ["/admin/requests", "/admin/reports", "/admin/contracts", "/admin/properties"]
  const open = (role: Parameters<typeof canOpenPage>[1]) => sections.filter((path) => canOpenPage(path, role, env))
  assert.deepEqual(open("ADMIN"), sections)
  assert.deepEqual(open("CONTRACT_OFFICER"), ["/admin/requests", "/admin/contracts", "/admin/properties"])
  for (const role of ["DEPT_HEAD", "EMPLOYEE"] as const) {
    assert.deepEqual(open(role), ["/admin/requests"], role)
  }
  assert.deepEqual(open("TENANT"), [])
  assert.deepEqual(open(null), [])
})

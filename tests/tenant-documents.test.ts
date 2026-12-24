import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import {
  assertCanReadTenantDocument,
  isTenantDocumentType,
  tenantDocumentKey,
} from "../lib/tenant-documents"
import { createTenantDocumentHandlers } from "../lib/tenant-documents-route"

test("only CONTRACT ACT INVOICE are accepted tenant document types", () => {
  assert.equal(isTenantDocumentType("CONTRACT"), true)
  assert.equal(isTenantDocumentType("ACT"), true)
  assert.equal(isTenantDocumentType("INVOICE"), true)
  assert.equal(isTenantDocumentType("ADD_AGREEMENT"), false)
})

test("tenant cannot read another tenant document", () => {
  assert.throws(
    () => assertCanReadTenantDocument({ id: "t1", role: "TENANT" }, { tenantId: "t2" }),
    /FORBIDDEN/,
  )
})

test("admin, contract officer and owning tenant can read a tenant document", () => {
  assert.equal(assertCanReadTenantDocument({ id: "t1", role: "TENANT" }, { tenantId: "t1" }), true)
  assert.equal(assertCanReadTenantDocument({ id: "a1", role: "ADMIN" }, { tenantId: "t1" }), true)
  assert.equal(assertCanReadTenantDocument({ id: "c1", role: "CONTRACT_OFFICER" }, { tenantId: "t1" }), true)
  assert.throws(
    () => assertCanReadTenantDocument({ id: "e1", role: "EMPLOYEE" }, { tenantId: "t1" }),
    /FORBIDDEN/,
  )
})

function memoryDocs() {
  const rows = new Map<string, {
    id: string; tenantId: string; type: string; title: string; fileName: string; storageKey: string; createdAt: Date
  }>()
  const files = new Map<string, Buffer>()
  let seq = 1
  return createTenantDocumentHandlers({
    env: { UKETRO_FEATURE_DOCUMENTS: "true" },
    requireUser: async (request) => {
      const role = request.headers.get("x-test-role")
      const id = request.headers.get("x-test-user") ?? "actor"
      if (!role) return null
      return { id, role }
    },
    listDocuments: async (user) =>
      user.role === "ADMIN" || user.role === "CONTRACT_OFFICER"
        ? [...rows.values()]
        : [...rows.values()].filter((row) => row.tenantId === user.id),
    listTenants: async () => [{ id: "t1", firstName: "Иван", lastName: "Арендаторов", companyName: "ООО Альфа" }],
    createDocument: async (input) => {
      const storageKey = tenantDocumentKey(input.tenantId, `${seq}.pdf`)
      files.set(storageKey, input.bytes)
      const row = {
        id: `d${seq++}`,
        tenantId: input.tenantId,
        type: input.type,
        title: input.title,
        fileName: input.fileName,
        storageKey,
        createdAt: new Date("2026-08-27T00:00:00.000Z"),
      }
      rows.set(row.id, row)
      return row
    },
    findDocument: async (id) => rows.get(id) ?? null,
    deleteDocument: async (id) => {
      const row = rows.get(id)
      if (!row) return null
      rows.delete(id)
      files.delete(row.storageKey)
      return row
    },
    readDocument: async (key) => files.get(key) ?? null,
    tenantExists: async (id) => id === "t1",
  })
}

function request(path: string, init: { method?: string; role?: string; user?: string; body?: BodyInit; headers?: HeadersInit } = {}) {
  const headers = new Headers(init.headers)
  if (init.role) headers.set("x-test-role", init.role)
  if (init.user) headers.set("x-test-user", init.user)
  return new Request(`https://uketro.ru${path}`, { method: init.method ?? "GET", headers, body: init.body })
}

test("documents stay closed when the capability is off", async () => {
  const api = createTenantDocumentHandlers({
    env: { UKETRO_FEATURE_DOCUMENTS: "false" },
    requireUser: async () => ({ id: "a", role: "ADMIN" }),
    listDocuments: async () => [],
    createDocument: async () => { throw new Error("no") },
    findDocument: async () => null,
    deleteDocument: async () => null,
    readDocument: async () => null,
    tenantExists: async () => true,
  })
  const response = await api.GET(request("/api/tenant-documents", { role: "ADMIN" }))
  assert.equal(response.status, 404)
})

test("tenant cannot download another tenant file and storage stays under documents/<id>", async () => {
  const api = memoryDocs()
  const form = new FormData()
  form.set("tenantId", "t1")
  form.set("title", "Договор")
  form.set("type", "CONTRACT")
  form.set("file", new File([Buffer.from("%PDF-1.4")], "dogovor.pdf", { type: "application/pdf" }))
  const created = await api.POST(request("/api/tenant-documents", { method: "POST", role: "ADMIN", body: form }))
  assert.equal(created.status, 201)
  const doc = (await created.json()).document as { id: string; downloadUrl: string }
  assert.match(doc.downloadUrl, /\/api\/tenant-documents\//)
  assert.equal(tenantDocumentKey("t1", "1.pdf"), "documents/t1/1.pdf")
  const listed = await api.GET(request("/api/tenant-documents", { role: "TENANT", user: "t1" }))
  const body = await listed.json()
  assert.equal(body.documents[0].id, doc.id)
  const idor = await api.DOWNLOAD(
    request(`/api/tenant-documents/${doc.id}/download`, { role: "TENANT", user: "t2" }),
    { params: Promise.resolve({ id: doc.id }) },
  )
  assert.equal(idor.status, 404, "чужой документ неотличим от несуществующего")
  const own = await api.DOWNLOAD(
    request(`/api/tenant-documents/${doc.id}/download`, { role: "TENANT", user: "t1" }),
    { params: Promise.resolve({ id: doc.id }) },
  )
  assert.equal(own.status, 200)
  assert.equal(own.headers.get("Cache-Control"), "private, no-store")
  assert.equal(
    own.headers.get("Content-Disposition"),
    'attachment; filename="dogovor.pdf"; filename*=UTF-8\'\'dogovor.pdf',
  )
})

test("downloading document with Unicode and spaces produces RFC 6266 and RFC 5987 Content-Disposition", async () => {
  const api = memoryDocs()
  const form = new FormData()
  form.set("tenantId", "t1")
  form.set("title", "Договор аренды 2026")
  form.set("type", "CONTRACT")
  form.set("file", new File([Buffer.from("%PDF-1.4")], "договор 2026.pdf", { type: "application/pdf" }))
  const created = await api.POST(request("/api/tenant-documents", { method: "POST", role: "ADMIN", body: form }))
  assert.equal(created.status, 201)
  const doc = (await created.json()).document as { id: string }
  const res = await api.DOWNLOAD(
    request(`/api/tenant-documents/${doc.id}/download`, { role: "TENANT", user: "t1" }),
    { params: Promise.resolve({ id: doc.id }) },
  )
  assert.equal(res.status, 200)
  const cd = res.headers.get("Content-Disposition") ?? ""
  assert.match(cd, /^attachment;/)
  assert.match(cd, /filename="dogovor 2026\.pdf"/)
  assert.match(cd, /filename\*=UTF-8''%D0%B4%D0%BE%D0%B3%D0%BE%D0%B2%D0%BE%D1%80%202026\.pdf/)
  assert.equal(cd.includes("%20"), true)
  assert.equal(cd.includes("+"), false)
})

test("EMPLOYEE cannot upload documents", async () => {
  const api = memoryDocs()
  const form = new FormData()
  form.set("tenantId", "t1")
  form.set("title", "Акт")
  form.set("type", "ACT")
  form.set("file", new File([Buffer.from("%PDF")], "act.pdf", { type: "application/pdf" }))
  const response = await api.POST(request("/api/tenant-documents", { method: "POST", role: "EMPLOYEE", body: form }))
  assert.equal(response.status, 403)
})

test("CONTRACT_OFFICER can list, upload and download documents, receives tenants and canDelete=false, cannot DELETE", async () => {
  const api = memoryDocs()
  const form = new FormData()
  form.set("tenantId", "t1")
  form.set("title", "Договор отдела аренды")
  form.set("type", "CONTRACT")
  form.set("file", new File([Buffer.from("%PDF-1.4")], "contract.pdf", { type: "application/pdf" }))

  const uploaded = await api.POST(request("/api/tenant-documents", { method: "POST", role: "CONTRACT_OFFICER", body: form }))
  assert.equal(uploaded.status, 201)
  const docId = (await uploaded.json()).document.id as string

  const officerList = await api.GET(request("/api/tenant-documents", { role: "CONTRACT_OFFICER" }))
  assert.equal(officerList.status, 200)
  const officerBody = await officerList.json()
  assert.equal(officerBody.documents.length, 1)
  assert.equal(officerBody.canDelete, false)
  assert.deepEqual(officerBody.tenants, [{ id: "t1", firstName: "Иван", lastName: "Арендаторов", companyName: "ООО Альфа" }])

  const adminList = await api.GET(request("/api/tenant-documents", { role: "ADMIN" }))
  assert.equal((await adminList.json()).canDelete, true)

  const tenantList = await api.GET(request("/api/tenant-documents", { role: "TENANT", user: "t1" }))
  const tenantBody = await tenantList.json()
  assert.equal("tenants" in tenantBody, false, "арендатору не отдаётся список арендаторов")
  assert.equal("canDelete" in tenantBody, false)

  const downloaded = await api.DOWNLOAD(
    request(`/api/tenant-documents/${docId}/download`, { role: "CONTRACT_OFFICER" }),
    { params: Promise.resolve({ id: docId }) },
  )
  assert.equal(downloaded.status, 200)

  // Удаление документов из БД остаётся строго ADMIN-only.
  const delOfficer = await api.DELETE(
    request(`/api/tenant-documents/${docId}`, { method: "DELETE", role: "CONTRACT_OFFICER" }),
    { params: Promise.resolve({ id: docId }) },
  )
  assert.equal(delOfficer.status, 403)

  const delAdmin = await api.DELETE(
    request(`/api/tenant-documents/${docId}`, { method: "DELETE", role: "ADMIN" }),
    { params: Promise.resolve({ id: docId }) },
  )
  assert.equal(delAdmin.status, 200)
})

test("document UI pages call the tenant-documents API and hide delete when !canDelete", () => {
  const admin = readFileSync(join(process.cwd(), "app/admin/contracts/page.tsx"), "utf8")
  const tenant = readFileSync(join(process.cwd(), "app/dashboard/contracts/page.tsx"), "utf8")
  assert.match(admin, /\/api\/tenant-documents/)
  assert.match(admin, /canDelete/)
  assert.doesNotMatch(admin, /\/api\/users/)
  assert.match(tenant, /\/api\/tenant-documents/)
  assert.doesNotMatch(admin, /FeaturePlaceholder/)
})

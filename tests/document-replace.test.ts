import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { createDocumentReplaceHandler } from "../lib/document-replace-route"

test("replace is closed without documents capability", async () => {
  const handler = createDocumentReplaceHandler({
    env: { UKETRO_FEATURE_DOCUMENTS: "false" },
    requireUser: async () => ({ id: "a", role: "ADMIN" }),
    findDocument: async () => ({ id: "d1", tenantId: "t1", fileName: "a.pdf", storageKey: "documents/t1/a.pdf" }),
    replaceBytes: async () => {},
    writeAudit: async () => {},
  })
  const form = new FormData()
  form.set("file", new File([Buffer.from("%PDF")], "b.pdf", { type: "application/pdf" }))
  const response = await handler(
    new Request("https://uketro.ru/api/admin/documents/d1/replace", { method: "POST", body: form }),
    { params: Promise.resolve({ id: "d1" }) },
  )
  assert.equal(response.status, 404)
})

test("ADMIN replaces PDF and writes DOCUMENT_REPLACED without keeping old bytes", async () => {
  const store = { key: "documents/t1/old.pdf", bytes: Buffer.from("OLD"), fileName: "old.pdf" }
  const audits: string[] = []
  const handler = createDocumentReplaceHandler({
    env: { UKETRO_FEATURE_DOCUMENTS: "true" },
    requireUser: async () => ({ id: "a", role: "ADMIN" }),
    findDocument: async (id) => id === "d1" ? { id: "d1", tenantId: "t1", fileName: store.fileName, storageKey: store.key } : null,
    replaceBytes: async (key, fileName, bytes) => {
      assert.equal(key, store.key)
      store.bytes = Buffer.from(bytes)
      store.fileName = fileName
    },
    writeAudit: async (event) => { audits.push(event.type) },
  })
  const form = new FormData()
  form.set("file", new File([Buffer.from("NEWPDF")], "new.pdf", { type: "application/pdf" }))
  const response = await handler(
    new Request("https://uketro.ru/x", { method: "POST", body: form }),
    { params: Promise.resolve({ id: "d1" }) },
  )
  assert.equal(response.status, 200)
  assert.equal(store.fileName, "new.pdf")
  assert.equal(store.bytes.toString(), "NEWPDF")
  assert.deepEqual(audits, ["DOCUMENT_REPLACED"])
})

test("CONTRACT_OFFICER can replace PDF, while EMPLOYEE and DEPT_HEAD cannot", async () => {
  const store = { key: "documents/t1/old.pdf", bytes: Buffer.from("OLD"), fileName: "old.pdf" }
  const makeHandler = (role: string) =>
    createDocumentReplaceHandler({
      env: { UKETRO_FEATURE_DOCUMENTS: "true" },
      requireUser: async () => ({ id: "u1", role }),
      findDocument: async () => ({ id: "d1", tenantId: "t1", fileName: store.fileName, storageKey: store.key }),
      replaceBytes: async (_key, fileName, bytes) => {
        store.bytes = Buffer.from(bytes)
        store.fileName = fileName
      },
      writeAudit: async () => {},
    })

  for (const role of ["EMPLOYEE", "DEPT_HEAD"]) {
    const form = new FormData()
    form.set("file", new File([Buffer.from("%PDF")], "b.pdf", { type: "application/pdf" }))
    const response = await makeHandler(role)(
      new Request("https://uketro.ru/x", { method: "POST", body: form }),
      { params: Promise.resolve({ id: "d1" }) },
    )
    assert.equal(response.status, 403, role)
  }

  const form = new FormData()
  form.set("file", new File([Buffer.from("%PDF-NEW")], "updated.pdf", { type: "application/pdf" }))
  const ok = await makeHandler("CONTRACT_OFFICER")(
    new Request("https://uketro.ru/x", { method: "POST", body: form }),
    { params: Promise.resolve({ id: "d1" }) },
  )
  assert.equal(ok.status, 200)
  assert.equal(store.fileName, "updated.pdf")
})

test("admin documents list has replace action", () => {
  const source = readFileSync(join(process.cwd(), "app/admin/contracts/page.tsx"), "utf8")
  assert.match(source, /Заменить/)
  assert.match(source, /\/replace/)
})

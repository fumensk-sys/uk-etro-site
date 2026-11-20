import assert from "node:assert/strict"
import test from "node:test"
import { createFileHandlers, SENSITIVE_OWNER_KINDS } from "../lib/files/files-route"
import type { StoredFileRecord } from "../lib/files/store"
import type { ProductionRole } from "../lib/role-policy"

// Сканы договоров 1С (ownerKind leaseContract): решение по ролям — в lib/access/resources/leases.ts,
// здесь — что маршрут файлов отказывает без раскрытия и пишет каждое скачивание в журнал.
const scan: StoredFileRecord = {
  id: "file-scan",
  ownerKind: "leaseContract",
  ownerId: "lease-1",
  purpose: "import:contract",
  originalName: "Договор 51-12.pdf",
  mime: "application/pdf",
  size: 4,
  sha256: "x",
  storageKey: "imports/2026-11/x.pdf",
  visibility: "PRIVATE",
  status: "READY",
  uploadedById: null,
  createdAt: new Date(),
}
const ctx = { params: Promise.resolve({ id: "file-scan" }) }

function handlers(role: ProductionRole, decision: "allow" | "not_found", audits: unknown[]) {
  return createFileHandlers({ consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    loadActor: async () => ({ id: `user-${role}`, role, departmentId: null }),
    findFile: async () => scan,
    decideAccess: async () => decision,
    readBytes: async () => Buffer.from("%PDF"),
    audit: async (entry) => void audits.push(entry),
  })
}

test("скачивание скана договора пишется в журнал; отказ — 404 без записи и без раскрытия", async () => {
  const audits: unknown[] = []
  const ok = await handlers("CONTRACT_OFFICER", "allow", audits).GET(new Request("http://x/api/files/file-scan"), ctx)
  assert.equal(ok.status, 200)
  assert.deepEqual(audits, [
    { actorId: "user-CONTRACT_OFFICER", action: "file.download", entity: "StoredFile", entityId: "file-scan", after: { ownerKind: "leaseContract", ownerId: "lease-1", purpose: "import:contract" } },
  ])
  const denied: unknown[] = []
  const master = await handlers("EMPLOYEE", "not_found", denied).GET(new Request("http://x/api/files/file-scan"), ctx)
  assert.equal(master.status, 404)
  assert.equal(denied.length, 0)
  assert.ok(SENSITIVE_OWNER_KINDS.has("paidWork") && SENSITIVE_OWNER_KINDS.has("counterparty"))
})

test("реестр 1С: ADMIN и договорной отдел видят, мастер, руководитель и арендатор — нет; несуществующий — 404", async () => {
  const { decide } = await import("../lib/access/resources/leases")
  const exists = async () => true
  const roles: Record<string, string> = {}
  for (const role of ["ADMIN", "CONTRACT_OFFICER", "EMPLOYEE", "DEPT_HEAD", "TENANT", "LANDLORD"] as ProductionRole[]) {
    roles[role] = await decide({ id: role, role, departmentId: null }, exists, "download")
  }
  assert.deepEqual(roles, { ADMIN: "allow", CONTRACT_OFFICER: "allow", EMPLOYEE: "not_found", DEPT_HEAD: "not_found", TENANT: "not_found", LANDLORD: "not_found" })
  assert.equal(await decide({ id: "c", role: "CONTRACT_OFFICER", departmentId: null }, exists, "delete"), "forbidden", "договорной отдел только читает")
  assert.equal(await decide({ id: "a", role: "ADMIN", departmentId: null }, async () => false, "download"), "not_found")
  let queried = false
  await decide({ id: "t", role: "TENANT", departmentId: null }, async () => ((queried = true), true), "download")
  assert.equal(queried, false, "чужой роли объект даже не ищется")
})

import assert from "node:assert/strict"
import test from "node:test"
import { createFileHandlers } from "../lib/files/files-route"
import { FILE_POLICIES } from "../lib/files/policies"
import { serveStoredFile } from "../lib/files/serve"
import { detectMime, MIME } from "../lib/files/signature"
import { readLimited, type StoredFileRecord } from "../lib/files/store"

const bytes = (...parts: Array<number[] | string>) =>
  Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part))))
// Настоящий ZIP без сжатия: локальные заголовки, центральный каталог и его конец (EOCD).
function zip(entries: Record<string, string>, comment = ""): Buffer {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const fileName = Buffer.from(name, "latin1")
    const data = Buffer.from(content, "latin1")
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(fileName.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(fileName.length, 28)
    entry.writeUInt32LE(offset, 42)
    parts.push(local, fileName, data)
    directory.push(entry, fileName)
    offset += local.length + fileName.length + data.length
  }
  const size = directory.reduce((total, part) => total + part.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(directory.length / 2, 8)
  end.writeUInt16LE(directory.length / 2, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(comment.length, 20)
  return Buffer.concat([...parts, ...directory, end, Buffer.from(comment, "latin1")])
}
const TYPES = { "[Content_Types].xml": "<Types/>" }

test("type is detected by signature, not by name or header", () => {
  assert.equal(detectMime(bytes([0xff, 0xd8, 0xff, 0xe0], "JFIF")), MIME.jpeg)
  assert.equal(detectMime(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), MIME.png)
  assert.equal(detectMime(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 ")), MIME.webp)
  assert.equal(detectMime(bytes("%PDF-1.7\n")), MIME.pdf)
  assert.equal(detectMime(zip({ ...TYPES, "word/document.xml": "<w:document/>" })), MIME.docx)
  assert.equal(detectMime(zip({ ...TYPES, "xl/workbook.xml": "<workbook/>" })), MIME.xlsx)
  assert.equal(detectMime(zip({ ...TYPES, "word/document.xml": "<w:document/>" }, "PK\x05\x06 в комментарии")), MIME.docx)
  assert.equal(detectMime(zip({ "evil.exe": "MZ" })), null)
  assert.equal(detectMime(bytes([0x50, 0x4b, 0x03, 0x04])), null)
  assert.equal(detectMime(bytes("<html><script>")), null)
  assert.equal(detectMime(bytes("GIF89a")), null)
  assert.equal(detectMime(bytes([0x4d, 0x5a])), null)
  assert.ok(FILE_POLICIES.images.mimes.every((mime) => mime.startsWith("image/")))
  assert.ok(FILE_POLICIES.imagesAndDocuments.maxBytes <= 30 * 1024 * 1024)
})

// Тип OOXML решают имена записей каталога ZIP, а не текст где-то в файле (замечание чата 7 к #18).
test("a ZIP is DOCX or XLSX only by its entry names", () => {
  assert.equal(detectMime(zip({ ...TYPES, "backup/password/list.txt": "x" })), null, "password/ is not word/")
  assert.equal(detectMime(zip({ "notes.txt": "[Content_Types].xml word/document.xml xl/workbook.xml" })), null, "names in the data")
  assert.equal(detectMime(zip({ "word/document.xml": "<w:document/>" })), null, "no [Content_Types].xml")
  assert.equal(detectMime(zip({ ...TYPES, "word/document.xml": "x", "xl/workbook.xml": "x" })), null, "both at once")
  const docx = zip({ ...TYPES, "word/document.xml": "<w:document/>" })
  assert.equal(detectMime(docx.subarray(0, docx.length - 1)), null, "cut archive")
  assert.equal(detectMime(Buffer.concat([docx, Buffer.from("tail")])), MIME.docx, "bytes after the archive end are tolerated")
  assert.equal(detectMime(Buffer.concat([docx, Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)])), MIME.docx, "stray end signature")
})

test("size is limited while reading, streams are cut at the limit", async () => {
  assert.equal((await readLimited(Buffer.alloc(10), 10)).byteLength, 10)
  await assert.rejects(readLimited(Buffer.alloc(11), 10), (error: { status: number; code: string }) => error.status === 413 && error.code === "FILE_TOO_LARGE")
  await assert.rejects(readLimited(new Blob([new Uint8Array(11)]), 10), /МБ/)
  let pulled = 0
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1
      controller.enqueue(new Uint8Array(4))
    },
  })
  await assert.rejects(readLimited(endless, 10), (error: { status: number }) => error.status === 413)
  assert.ok(pulled <= 4)
})

const file = (over: Partial<StoredFileRecord> = {}): StoredFileRecord => ({
  id: "f1",
  ownerKind: "request",
  ownerId: "r1",
  purpose: null,
  originalName: "Акт выполненных работ.pdf",
  mime: MIME.pdf,
  size: 5,
  sha256: "x",
  storageKey: "2026/10/a.pdf",
  visibility: "PRIVATE",
  status: "READY",
  uploadedById: "u-up",
  createdAt: new Date(),
  ...over,
})

test("serving sets private no-store, nosniff and RFC 5987 file name; only READY files", async () => {
  const response = await serveStoredFile(file(), { readBytes: async () => Buffer.from("%PDF-") })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "private, no-store")
  assert.equal(response.headers.get("x-content-type-options"), "nosniff")
  assert.equal(response.headers.get("content-type"), MIME.pdf)
  assert.match(response.headers.get("content-disposition") ?? "", /^inline; filename="[ -~]+"; filename\*=UTF-8''%D0%90%D0%BA%D1%82/)
  assert.equal((await serveStoredFile(file({ status: "QUARANTINED" }), { readBytes: async () => Buffer.from("x") })).status, 404)
  assert.equal((await serveStoredFile(file(), { readBytes: async () => null })).status, 404)
  const docx = await serveStoredFile(file({ mime: MIME.docx, originalName: "a.docx" }), { readBytes: async () => Buffer.from("PK") })
  assert.match(docx.headers.get("content-disposition") ?? "", /^attachment;/)
})

test("GET /api/files/:id: public for all, private by owner access, invisible is 404", async () => {
  const actors: Record<string, { id: string; role: "ADMIN" | "EMPLOYEE" | "TENANT"; departmentId: null }> = {
    admin: { id: "admin", role: "ADMIN", departmentId: null },
    staff: { id: "staff", role: "EMPLOYEE", departmentId: null },
    uploader: { id: "u-up", role: "TENANT", departmentId: null },
  }
  const run = async (record: StoredFileRecord | null, who: string | null, decision: "allow" | "forbidden" | "not_found" = "allow") => {
    const seen: Array<{ kind: string; id: string; action: string }> = []
    const handlers = createFileHandlers({ consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
      findFile: async () => record,
      loadActor: async () => (who ? actors[who] : null),
      decideAccess: async (_actor, target) => {
        seen.push(target)
        return decision
      },
      readBytes: async () => Buffer.from("%PDF-"),
    })
    const response = await handlers.GET(new Request("http://x/api/files/f1"), { params: Promise.resolve({ id: "f1" }) })
    return { status: response.status, seen }
  }
  assert.equal((await run(null, "admin")).status, 404)
  assert.equal((await run(file({ visibility: "PUBLIC" }), null)).status, 200)
  assert.equal((await run(file(), null)).status, 404)
  const allowed = await run(file(), "staff")
  assert.equal(allowed.status, 200)
  assert.deepEqual(allowed.seen, [{ kind: "request", id: "r1", action: "download" }])
  assert.equal((await run(file(), "staff", "not_found")).status, 404)
  assert.equal((await run(file(), "staff", "forbidden")).status, 403)
  assert.equal((await run(file({ ownerId: null }), "uploader")).status, 200)
  assert.equal((await run(file({ ownerId: null }), "admin")).status, 200)
  assert.equal((await run(file({ ownerId: null }), "staff")).status, 404)
  assert.equal((await run(file({ status: "PENDING", visibility: "PUBLIC" }), null)).status, 404)
})

test("SEC-05 ч. 1: служебные RequestPhoto (BEFORE/AFTER/SIGNATURE), включая исторические записи с ownerKind 'request', закрыты от TENANT (404), а обычные вложения заявки открыты", async () => {
  const tenant = { id: "t-author", role: "TENANT" as const, departmentId: null }
  const employee = { id: "emp-1", role: "EMPLOYEE" as const, departmentId: null }

  const checkDownload = async (
    record: StoredFileRecord,
    actor: typeof tenant | typeof employee,
    isLegacyPhotoInDb = false,
  ) => {
    const seenKinds: string[] = []
    const handlers = createFileHandlers({
      consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
      findFile: async () => record,
      loadActor: async () => actor,
      isRequestPhotoFile: async () => isLegacyPhotoInDb,
      decideAccess: async (who, target) => {
        seenKinds.push(target.kind)
        if (target.kind === "requestPhoto") {
          return who.role === "TENANT" ? "not_found" : "allow"
        }
        return "allow"
      },
      readBytes: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    })
    const res = await handlers.GET(new Request(`http://x/api/files/${record.id}`), {
      params: Promise.resolve({ id: record.id }),
    })
    return { status: res.status, seenKinds }
  }

  // 1. Новое служебное фото/подпись с ownerKind: "requestPhoto"
  const newSignature = file({
    id: "f-sig",
    ownerKind: "requestPhoto",
    ownerId: "req-1",
    purpose: "employee-signature",
    mime: MIME.png,
    originalName: "signature.png",
  })
  assert.deepEqual(await checkDownload(newSignature, tenant), { status: 404, seenKinds: ["requestPhoto"] })
  assert.deepEqual(await checkDownload(newSignature, employee), { status: 200, seenKinds: ["requestPhoto"] })

  // 2. Существующая запись в БД с историческим ownerKind: "request" и purpose: "employee-after"
  const legacyAfter = file({
    id: "f-legacy-after",
    ownerKind: "request",
    ownerId: "req-1",
    purpose: "employee-after",
    mime: MIME.png,
    originalName: "after.png",
  })
  assert.deepEqual(await checkDownload(legacyAfter, tenant), { status: 404, seenKinds: ["requestPhoto"] })
  assert.deepEqual(await checkDownload(legacyAfter, employee), { status: 200, seenKinds: ["requestPhoto"] })

  // 3. Существующая запись в БД без purpose, но привязанная в таблице RequestPhoto
  const legacyDbLinked = file({
    id: "f-legacy-db",
    ownerKind: "request",
    ownerId: "req-1",
    purpose: null,
    mime: MIME.png,
    originalName: "before.png",
  })
  assert.deepEqual(await checkDownload(legacyDbLinked, tenant, true), { status: 404, seenKinds: ["requestPhoto"] })

  // 4. Обычное вложение автора заявки (RequestAttachment) остаётся доступным TENANT
  const regularAttachment = file({
    id: "f-att",
    ownerKind: "request",
    ownerId: "req-1",
    purpose: "attachment",
    mime: MIME.pdf,
    originalName: "act.pdf",
  })
  assert.deepEqual(await checkDownload(regularAttachment, tenant, false), { status: 200, seenKinds: ["request"] })
})

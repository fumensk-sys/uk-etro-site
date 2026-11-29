import assert from "node:assert/strict"
import test from "node:test"
import { createFileHandlers } from "../lib/files/files-route"
import type { StoredFileRecord } from "../lib/files/store"
import { canHaveThumbnail, renderThumbnail, thumbnailUrl } from "../lib/files/thumbnails"

type SharpLike = (input?: unknown, options?: unknown) => {
  jpeg(): { withMetadata(options: unknown): { toBuffer(): Promise<Buffer> } }
  metadata(): Promise<{ width?: number; height?: number; format?: string; orientation?: number; exif?: Buffer }>
}

async function photoWithExif(): Promise<Buffer> {
  const sharp = (await import("sharp")).default as unknown as SharpLike
  // Снимок «с телефона»: 800×400 пикселей, ориентация 6 (повернуть на 90°) и геометка в EXIF.
  return sharp({ create: { width: 800, height: 400, channels: 3, background: { r: 30, g: 120, b: 200 } } })
    .jpeg()
    .withMetadata({ orientation: 6, exif: { IFD3: { GPSLatitudeRef: "N", GPSLatitude: "55/1 1/1 0/1" } } })
    .toBuffer()
}

test("уменьшенная копия: автоповорот по EXIF, ≤ 480 по большей стороне, WebP без метаданных и геометки", async () => {
  const original = await photoWithExif()
  const sharp = (await import("sharp")).default as unknown as SharpLike
  const source = await sharp(original).metadata()
  assert.equal(source.orientation, 6)
  assert.ok(source.exif, "у исходника есть EXIF")

  const thumb = await renderThumbnail(original)
  const meta = await sharp(thumb).metadata()
  assert.equal(meta.format, "webp")
  assert.deepEqual([meta.width, meta.height], [240, 480], "кадр повёрнут: портрет, большая сторона 480")
  assert.equal(meta.orientation, undefined)
  assert.equal(meta.exif, undefined, "EXIF и геометка удалены")
  assert.ok(thumb.byteLength < original.byteLength)
})

test("маленькое изображение не увеличивается; повреждённый файл — ошибка, а не пустая копия", async () => {
  const sharp = (await import("sharp")).default as unknown as SharpLike
  const small = await sharp({ create: { width: 100, height: 60, channels: 3, background: "#fff" } }).jpeg().withMetadata({}).toBuffer()
  const meta = await sharp(await renderThumbnail(small)).metadata()
  assert.deepEqual([meta.width, meta.height], [100, 60])
  await assert.rejects(renderThumbnail(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a])))
  assert.equal(canHaveThumbnail("application/pdf"), false)
  assert.equal(thumbnailUrl("abc"), "/api/files/abc?variant=thumb")
})

const file = (overrides: Partial<StoredFileRecord> = {}): StoredFileRecord => ({
  id: "file-1",
  ownerKind: "request",
  ownerId: "req-1",
  purpose: "employee-after",
  originalName: "после.jpg",
  mime: "image/jpeg",
  size: 10,
  sha256: "x",
  storageKey: "2026/11/x.jpg",
  visibility: "PRIVATE",
  status: "READY",
  uploadedById: "master",
  createdAt: new Date(),
  ...overrides,
})

const ctx = { params: Promise.resolve({ id: "file-1" }) }

test("?variant=thumb: права проверяются по оригиналу до генерации; чужому — 404 без построения копии", async () => {
  let built = 0
  const thumb = file({ id: "thumb-1", mime: "image/webp", originalName: "после-preview.webp", storageKey: "2026/11/t.webp" })
  const handlers = (decision: "allow" | "not_found" | "forbidden") =>
    createFileHandlers({ consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
      loadActor: async () => ({ id: "tenant-b", role: "TENANT", departmentId: null }),
      findFile: async () => file(),
      decideAccess: async () => decision,
      readBytes: async () => Buffer.from("webp-bytes"),
      ensureThumbnail: async () => {
        built += 1
        return thumb
      },
    })
  const denied = await handlers("not_found").GET(new Request("http://x/api/files/file-1?variant=thumb"), ctx)
  assert.equal(denied.status, 404)
  assert.equal(built, 0)

  const ok = await handlers("allow").GET(new Request("http://x/api/files/file-1?variant=thumb"), ctx)
  assert.equal(ok.status, 200)
  assert.equal(built, 1)
  assert.equal(ok.headers.get("content-type"), "image/webp")
  assert.equal(ok.headers.get("cache-control"), "private, no-store")
  assert.equal(ok.headers.get("x-content-type-options"), "nosniff")

  const unknown = await handlers("allow").GET(new Request("http://x/api/files/file-1?variant=../../etc"), ctx)
  assert.equal(unknown.status, 404, "неизвестный вариант не раскрывается")
})

test("?variant=thumb для не-изображения — 404; копия не построилась — отдаётся оригинал", async () => {
  const pdf = createFileHandlers({ consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    loadActor: async () => ({ id: "a", role: "ADMIN", departmentId: null }),
    findFile: async () => file({ mime: "application/pdf", originalName: "договор.pdf" }),
    decideAccess: async () => "allow",
    readBytes: async () => Buffer.from("%PDF"),
  })
  assert.equal((await pdf.GET(new Request("http://x/api/files/file-1?variant=thumb"), ctx)).status, 404)
  const fallback = createFileHandlers({ consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    loadActor: async () => ({ id: "a", role: "ADMIN", departmentId: null }),
    findFile: async () => file(),
    decideAccess: async () => "allow",
    readBytes: async () => Buffer.from("jpeg"),
    ensureThumbnail: async () => null,
  })
  const res = await fallback.GET(new Request("http://x/api/files/file-1?variant=thumb"), ctx)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get("content-type"), "image/jpeg")
})

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { publicCatalogPhotoHash, publicCatalogPhotoPath } from "../lib/public-catalog-photos"
import { createPublicCatalogPhotoHandler } from "../lib/public-catalog-photos-route"

test("catalog-asset urls stay on the public photo prefix", () => {
  assert.equal(publicCatalogPhotoPath("/properties/object-1/001.png"), "/properties/object-1/001.png")
})

test("upload keys become hashed public routes without listing", () => {
  const url = "properties/p1/secret.jpeg"
  assert.match(publicCatalogPhotoPath(url), /^\/api\/public\/catalog-photos\/[a-f0-9]{64}$/)
  assert.equal(publicCatalogPhotoPath(url).includes("secret"), false)
})

test("unknown hash is 404 and known hash is immutable with nosniff and safe Content-Type", async () => {
  const key = "properties/p1/a.jpeg"
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
  const pngKey = "properties/p1/b.bin"
  const GET = createPublicCatalogPhotoHandler({
    listPublishedPhotos: async () => [
      { url: key, bytes: Buffer.from("jpeg") },
      { url: pngKey, bytes: pngBytes },
    ],
  })
  const miss = await GET(new Request("https://uketro.ru/x"), { params: Promise.resolve({ hash: "00".repeat(32) }) })
  assert.equal(miss.status, 404)
  const hit = await GET(new Request("https://uketro.ru/x"), { params: Promise.resolve({ hash: publicCatalogPhotoHash(key) }) })
  assert.equal(hit.status, 200)
  assert.equal(hit.headers.get("Cache-Control"), "public, max-age=31536000, immutable")
  assert.equal(hit.headers.get("X-Content-Type-Options"), "nosniff")
  assert.equal(hit.headers.get("Content-Type"), "image/jpeg")

  const pngHit = await GET(new Request("https://uketro.ru/x"), { params: Promise.resolve({ hash: publicCatalogPhotoHash(pngKey) }) })
  assert.equal(pngHit.status, 200)
  assert.equal(pngHit.headers.get("X-Content-Type-Options"), "nosniff")
  assert.equal(pngHit.headers.get("Content-Type"), "image/png")
})

test("admin properties editor has photo grid and no frozen-catalog copy", () => {
  const source = readFileSync(join(process.cwd(), "app/admin/properties/page.tsx"), "utf8")
  assert.match(source, /миниатюр|preview|thumbnail|Фото/)
  assert.doesNotMatch(source, /Публичный каталог не изменяется/)
  assert.match(source, /monthlyRent|цена|Цена/)
})

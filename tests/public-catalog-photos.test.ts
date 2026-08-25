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

test("unknown hash is 404 and known hash is immutable", async () => {
  const key = "properties/p1/a.jpeg"
  const GET = createPublicCatalogPhotoHandler({
    listPublishedPhotos: async () => [{ url: key, bytes: Buffer.from("jpeg") }],
  })
  const miss = await GET(new Request("https://uketro.ru/x"), { params: Promise.resolve({ hash: "00".repeat(32) }) })
  assert.equal(miss.status, 404)
  const hit = await GET(new Request("https://uketro.ru/x"), { params: Promise.resolve({ hash: publicCatalogPhotoHash(key) }) })
  assert.equal(hit.status, 200)
  assert.equal(hit.headers.get("Cache-Control"), "public, max-age=31536000, immutable")
})

test("admin properties editor has photo grid and no frozen-catalog copy", () => {
  const source = readFileSync(join(process.cwd(), "app/admin/properties/page.tsx"), "utf8")
  assert.match(source, /миниатюр|preview|thumbnail|Фото/)
  assert.doesNotMatch(source, /Публичный каталог не изменяется/)
  assert.match(source, /monthlyRent|цена|Цена/)
})

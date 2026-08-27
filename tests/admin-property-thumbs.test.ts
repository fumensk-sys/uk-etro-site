import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { publicCatalogPhotoPath } from "../lib/public-catalog-photos"

test("manifest photos map to public /properties URLs not the admin photo API", () => {
  const catalog = JSON.parse(readFileSync(join(process.cwd(), "data/catalog/production-catalog-20260824.json"), "utf8")) as {
    photos: Array<{ url: string; premiseId: string }>
    premises: Array<{ id: string; isArchived: boolean }>
  }
  const live = new Set(catalog.premises.filter((row) => !row.isArchived).map((row) => row.id))
  const photos = catalog.photos.filter((row) => live.has(row.premiseId))
  assert.ok(photos.length >= 80)
  for (const photo of photos) {
    const src = publicCatalogPhotoPath(photo.url)
    assert.match(src, /^\/properties\/object-\d+\//)
    assert.doesNotMatch(src, /\/api\/admin\/properties\//)
  }
})

test("admin property editor uses public photo URLs and plain img", () => {
  const source = readFileSync(join(process.cwd(), "app/admin/properties/page.tsx"), "utf8")
  assert.doesNotMatch(source, /next\/image/)
  assert.match(source, /publicCatalogPhotoPath|publicSrc|\/properties\//)
  assert.match(source, /onError/)
  assert.match(source, /loading=\"lazy\"/)
})

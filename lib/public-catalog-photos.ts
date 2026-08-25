import { createHash } from "node:crypto"

export function publicCatalogPhotoHash(storageKey: string) {
  return createHash("sha256").update(storageKey).digest("hex")
}

export function publicCatalogPhotoPath(url: string) {
  if (url.startsWith("/properties/") || url.startsWith("http://") || url.startsWith("https://")) {
    return url
  }
  return `/api/public/catalog-photos/${publicCatalogPhotoHash(url)}`
}

import { readFile } from "node:fs/promises"
import path from "node:path"
import { listCatalogPremiseIds } from "@/lib/catalog"
import { prisma } from "@/lib/prisma"
import { getUploadsDirectory } from "@/lib/file-storage"
import { createPublicCatalogPhotoHandler } from "@/lib/public-catalog-photos-route"

function resolveStored(storageKey: string) {
  const root = path.resolve(getUploadsDirectory())
  const resolved = path.resolve(root, ...storageKey.split("/"))
  const relative = path.relative(root, resolved)
  if (!storageKey.startsWith("properties/") || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("INVALID_PHOTO_KEY")
  }
  return resolved
}

export const GET = createPublicCatalogPhotoHandler({
  async listPublishedPhotos() {
    // Фото только помещений публичной выдачи: скрытое помещение (ТЗ 3.7) не светит и фото.
    const rows = await prisma.premisePhoto.findMany({
      where: { premiseId: { in: await listCatalogPremiseIds() } },
      select: { url: true },
    })
    const photos: Array<{ url: string; bytes: Buffer | null }> = []
    for (const row of rows) {
      if (row.url.startsWith("/properties/") || row.url.startsWith("http")) continue
      try {
        photos.push({ url: row.url, bytes: await readFile(resolveStored(row.url)) })
      } catch {
        photos.push({ url: row.url, bytes: null })
      }
    }
    return photos
  },
})

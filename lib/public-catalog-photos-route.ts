import { NextResponse } from "next/server"
import { publicCatalogPhotoHash } from "@/lib/public-catalog-photos"

export function createPublicCatalogPhotoHandler(deps: {
  listPublishedPhotos: () => Promise<Array<{ url: string; bytes: Buffer | null }>>
}) {
  return async function GET(_request: Request, context: { params: Promise<{ hash: string }> }): Promise<NextResponse> {
    const { hash } = await context.params
    const photos = await deps.listPublishedPhotos()
    const match = photos.find((photo) => publicCatalogPhotoHash(photo.url) === hash)
    if (!match || !match.bytes) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: { "Cache-Control": "no-store" } })
    }
    return new NextResponse(match.bytes, {
      headers: {
        "Content-Type": match.url.endsWith(".png") ? "image/png" : "image/jpeg",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    })
  }
}

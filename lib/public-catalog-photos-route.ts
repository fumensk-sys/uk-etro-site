import { NextResponse } from "next/server"
import { detectMime, MIME } from "@/lib/files/signature"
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
    const detected = detectMime(match.bytes)
    const contentType =
      detected === MIME.png
        ? "image/png"
        : detected === MIME.jpeg
          ? "image/jpeg"
          : match.url.toLowerCase().endsWith(".png")
            ? "image/png"
            : "image/jpeg"
    return new NextResponse(match.bytes, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
      },
    })
  }
}

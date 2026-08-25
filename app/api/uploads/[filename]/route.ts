import { NextResponse } from "next/server"
import { readStoredFile } from "@/lib/file-storage"
import { requireCapability } from "@/lib/route-guards"

export const runtime = "nodejs"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ filename: string }> }
) {
  const disabled = requireCapability("documents")
  if (disabled) return disabled

  try {
    const { filename } = await params
    const file = await readStoredFile(filename)

    return new NextResponse(file.buffer, {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(file.size),
        "Cache-Control": "private, no-store",
      },
    })
  } catch {
    return NextResponse.json({ error: "Файл не найден." }, { status: 404 })
  }
}

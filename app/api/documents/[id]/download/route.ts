import path from "node:path"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { readStoredFile } from "@/lib/file-storage"
import { requireCapability } from "@/lib/route-guards"
import { buildContentDisposition } from "@/lib/file-utils"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("documents")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) {
    return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  }

  const { id } = await params
  const document = await prisma.document.findFirst({
    where: {
      id,
      // Договорные документы — ADMIN и договорной отдел; мастер их не видит (ТЗ 2.4, аудит 3.7).
      ...(user.role === "ADMIN" || user.role === "CONTRACT_OFFICER"
        ? {}
        : user.role === "LANDLORD"
          ? {
              contract: {
                premise: {
                  building: {
                    landlordId: user.id,
                  },
                },
              },
            }
          : {
              contract: {
                tenantId: user.id,
              },
            }),
    },
    select: {
      fileUrl: true,
      title: true,
    },
  })

  if (!document) {
    return NextResponse.json({ error: "Документ не найден." }, { status: 404 })
  }

  const filename = path.basename(document.fileUrl)
  const file = await readStoredFile(filename)
  const ext = path.extname(filename) || ".pdf"
  let downloadName = document.title?.trim() || filename
  if (ext && !downloadName.toLowerCase().endsWith(ext.toLowerCase())) {
    downloadName = `${downloadName}${ext}`
  }

  return new NextResponse(file.buffer, {
    status: 200,
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.size),
      "Content-Disposition": buildContentDisposition(downloadName, "attachment"),
      "Cache-Control": "private, no-store",
    },
  })
}

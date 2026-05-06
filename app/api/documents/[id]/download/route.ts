import path from "node:path"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { getPublicOrigin } from "@/lib/public-url"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await requireCurrentUser(request)

  if (!user) {
    return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  }

  const { id } = await params
  const document = await prisma.document.findFirst({
    where: {
      id,
      ...(user.role === "ADMIN" || user.role === "EMPLOYEE"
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
    },
  })

  if (!document) {
    return NextResponse.json({ error: "Документ не найден." }, { status: 404 })
  }

  const filename = path.basename(document.fileUrl)
  const downloadUrl = new URL(`/uploads/${filename}`, getPublicOrigin(request))

  return NextResponse.redirect(downloadUrl)
}

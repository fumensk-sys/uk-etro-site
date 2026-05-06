import { NextResponse } from "next/server"
import { requireCurrentUser } from "@/lib/auth-server"
import { sendDocumentToSbis } from "@/lib/document-service"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") return forbidden()

  const { id } = await params
  const document = await sendDocumentToSbis(id)

  if (!document) {
    return NextResponse.json({ error: "Документ не найден." }, { status: 404 })
  }

  return NextResponse.json({ document })
}

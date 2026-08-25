import { NextResponse } from "next/server"
import { requireCurrentUser } from "@/lib/auth-server"
import { sendDocumentToSbis } from "@/lib/document-service"
import { requireCapability } from "@/lib/route-guards"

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
  const disabled = requireCapability("sbis")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") return forbidden()

  const { id } = await params
  const result = await sendDocumentToSbis(id)

  return NextResponse.json({ error: result.error }, { status: 503 })
}

import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeDocument } from "@/lib/contract-serializers"
import { requireCapability } from "@/lib/route-guards"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

async function findAccessibleContract(id: string, userId: string, role: string) {
  return prisma.contract.findFirst({
    where: {
      id,
      ...(role === "ADMIN" || role === "EMPLOYEE"
        ? {}
        : role === "LANDLORD"
          ? {
              premise: {
                building: {
                  landlordId: userId,
                },
              },
            }
          : {
              tenantId: userId,
            }),
    },
    select: {
      id: true,
    },
  })
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("documents")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  const { id } = await params
  const contract = await findAccessibleContract(id, user.id, user.role)

  if (!contract) {
    return NextResponse.json({ error: "Договор не найден." }, { status: 404 })
  }

  const documents = await prisma.document.findMany({
    where: {
      contractId: id,
    },
    orderBy: {
      createdAt: "desc",
    },
  })

  return NextResponse.json({
    documents: documents.map(serializeDocument),
  })
}

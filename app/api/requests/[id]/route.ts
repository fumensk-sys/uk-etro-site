import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeRequest } from "@/lib/request-serializers"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

async function findAccessibleRequest(id: string, userId: string, role: string) {
  return prisma.request.findFirst({
    where: {
      id,
      ...(role === "ADMIN"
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
              authorId: userId,
            }),
    },
    include: {
      author: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          role: true,
        },
      },
      assignedTo: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          role: true,
        },
      },
      premise: {
        include: {
          building: {
            select: {
              id: true,
              name: true,
              address: true,
            },
          },
        },
      },
      comments: {
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              role: true,
            },
          },
        },
        orderBy: {
          createdAt: "asc",
        },
      },
    },
  })
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  const { id } = await params
  const foundRequest = await findAccessibleRequest(id, user.id, user.role)

  if (!foundRequest) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }

  return NextResponse.json({
    request: serializeRequest(foundRequest),
  })
}

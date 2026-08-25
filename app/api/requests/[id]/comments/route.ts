import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { requireCapability } from "@/lib/route-guards"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

async function canAccessRequest(requestId: string, userId: string, role: string) {
  return prisma.request.findFirst({
    where: {
      id: requestId,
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
    select: { id: true },
  })
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  try {
    const { id } = await params
    const body = (await request.json()) as { comment?: string }

    if (!body.comment?.trim()) {
      return NextResponse.json({ error: "Требуется комментарий." }, { status: 400 })
    }

    const requestAccess = await canAccessRequest(id, user.id, user.role)

    if (!requestAccess) {
      return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
    }

    const comment = await prisma.requestComment.create({
      data: {
        requestId: id,
        userId: user.id,
        comment: body.comment.trim(),
      },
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
    })

    return NextResponse.json(
      {
        comment: {
          id: comment.id,
          comment: comment.comment,
          createdAt: comment.createdAt.toISOString(),
          userId: comment.userId,
          userName: `${comment.user.firstName} ${comment.user.lastName}`.trim(),
          user: comment.user,
        },
      },
      { status: 201 }
    )
  } catch (error) {
    console.error("[api/requests/:id/comments][POST]", error)
    return NextResponse.json(
      { error: "Не удалось добавить комментарий." },
      { status: 500 }
    )
  }
}

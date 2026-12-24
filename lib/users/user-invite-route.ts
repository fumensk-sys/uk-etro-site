import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import {
  sendPortalUserInvite,
  type AccountInviteResult,
  type PortalUserInviteInput,
} from "@/lib/auth/password-reset-service"
import {
  ForbiddenAccountManagementError,
  assertAdminAccountManager,
} from "@/lib/role-policy"

const noStore = { "Cache-Control": "no-store" }

type Actor = { id: string; role: string }

type InviteTargetUser = {
  id: string
  email: string
  firstName: string
  lastName: string
  role: string
  isActive: boolean
}

export function createUserInviteHandler(deps: {
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  findUserById: (id: string) => Promise<InviteTargetUser | null>
  sendInvite: (input: PortalUserInviteInput) => Promise<AccountInviteResult>
}) {
  return async function POST(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ): Promise<NextResponse> {
    const currentUser = await deps.requireCurrentUser(request)
    if (!currentUser) {
      return NextResponse.json({ error: "Требуется авторизация." }, { status: 401, headers: noStore })
    }
    try {
      assertAdminAccountManager(currentUser)
    } catch (error) {
      if (error instanceof ForbiddenAccountManagementError) {
        return NextResponse.json({ error: "Доступ запрещён." }, { status: 403, headers: noStore })
      }
      throw error
    }

    const { id } = await context.params
    const target = await deps.findUserById(id)
    if (!target) {
      return NextResponse.json({ error: "Пользователь не найден." }, { status: 404, headers: noStore })
    }
    if (!target.isActive) {
      return NextResponse.json(
        {
          error: "Нельзя отправить приглашение отключённому пользователю. Сначала активируйте учётную запись.",
          code: "USER_INACTIVE",
        },
        { status: 409, headers: noStore },
      )
    }

    const status = await deps.sendInvite({
      userId: target.id,
      email: target.email,
      firstName: target.firstName,
      lastName: target.lastName,
      role: target.role,
      actorId: currentUser.id,
    })

    if (status === "sent") {
      return NextResponse.json(
        {
          ok: true,
          status,
          message: "Приглашение отправлено на электронную почту пользователя.",
        },
        { status: 200, headers: noStore },
      )
    }
    if (status === "queued") {
      return NextResponse.json(
        {
          ok: true,
          status,
          message: "Приглашение поставлено в очередь отправки.",
        },
        { status: 200, headers: noStore },
      )
    }
    if (status === "not-configured") {
      return NextResponse.json(
        {
          ok: false,
          status,
          code: "SMTP_NOT_CONFIGURED",
          error: "Отправка писем сейчас не настроена. Проверьте параметры почтового шлюза.",
        },
        { status: 503, headers: noStore },
      )
    }

    return NextResponse.json(
      {
        ok: false,
        status: "failed",
        code: "DELIVERY_FAILED",
        error: "Не удалось отправить приглашение. Повторите попытку позже.",
      },
      { status: 502, headers: noStore },
    )
  }
}

export const POST = createUserInviteHandler({
  requireCurrentUser,
  findUserById: (id) =>
    prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
      },
    }),
  sendInvite: sendPortalUserInvite,
})

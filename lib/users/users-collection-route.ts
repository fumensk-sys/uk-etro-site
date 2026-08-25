import { NextResponse } from "next/server"
import { UserRole } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { hashPassword } from "@/lib/auth"
import { requireCurrentUser } from "@/lib/auth-server"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import {
  ForbiddenAccountManagementError,
  assertAdminAccountManager,
  isCreatableRole,
} from "@/lib/role-policy"
import { serializeUser, splitFullName, userRequisiteSelect } from "@/lib/user-serializers"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

type Actor = { id: string; role: string; isActive: boolean; email: string; firstName: string; lastName: string }

export function createUsersCollectionHandlers(deps: {
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  findUserByEmail: (email: string) => Promise<{ id: string } | null>
  createUser: (input: {
    email: string
    firstName: string
    lastName: string
    phone: string
    role: string
    passwordHash: string
    isActive: boolean
  }) => Promise<{
    id: string
    email: string
    firstName: string
    lastName: string
    phone: string
    role: string
    companyName?: string
    inn?: string
    kpp?: string
    legalAddress?: string
    isActive: boolean
    createdAt: Date
  }>
  writeSecurityAudit: typeof writeSecurityAudit
  hashPassword: typeof hashPassword
}) {
  async function GET(request: Request) {
    const currentUser = await deps.requireCurrentUser(request)
    if (!currentUser) return unauthorized()
    try {
      assertAdminAccountManager(currentUser)
    } catch (error) {
      if (error instanceof ForbiddenAccountManagementError) return forbidden()
      throw error
    }
    return NextResponse.json({ users: [] })
  }

  async function POST(request: Request) {
    const currentUser = await deps.requireCurrentUser(request)
    if (!currentUser) return unauthorized()
    try {
      assertAdminAccountManager(currentUser)
    } catch (error) {
      if (error instanceof ForbiddenAccountManagementError) return forbidden()
      throw error
    }

    const body = (await request.json()) as {
      name?: string
      firstName?: string
      lastName?: string
      email?: string
      phone?: string
      role?: string
      password?: string
    }

    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : ""
    const phone = typeof body.phone === "string" ? body.phone.trim() : ""
    const password = typeof body.password === "string" ? body.password : ""
    const role = typeof body.role === "string" ? body.role.trim() : ""
    const derived = splitFullName(body.name ?? "")
    const firstName = body.firstName?.trim() || derived.firstName
    const lastName = body.lastName?.trim() || derived.lastName

    if (!isValidEmail(email) || !phone || firstName.length < 1 || lastName.length < 1) {
      return NextResponse.json({ error: "Требуются корректные email, имя, фамилия и телефон." }, { status: 400 })
    }
    if (!isCreatableRole(role)) {
      return NextResponse.json({ error: "Недопустимая роль." }, { status: 400 })
    }
    if (password.length < 12) {
      return NextResponse.json({ error: "Пароль должен содержать не менее 12 символов." }, { status: 400 })
    }
    if (await deps.findUserByEmail(email)) {
      return NextResponse.json({ error: "Пользователь с таким email уже существует." }, { status: 409 })
    }

    const passwordHash = await deps.hashPassword(password)
    const created = await deps.createUser({
      email,
      firstName,
      lastName,
      phone,
      role,
      passwordHash,
      isActive: true,
    })

    await deps.writeSecurityAudit({
      type: "USER_CREATED",
      success: true,
      userId: created.id,
      normalizedEmail: email,
    })

    return NextResponse.json({ user: serializeUser({
      ...created,
      role: created.role as "ADMIN" | "EMPLOYEE" | "TENANT" | "LANDLORD" | "LEAD",
      companyName: created.companyName ?? "",
      inn: created.inn ?? "",
      kpp: created.kpp ?? "",
      legalAddress: created.legalAddress ?? "",
      createdAt: created.createdAt ?? new Date(0),
    }) }, { status: 201 })
  }

  return { GET, POST }
}

const production = createUsersCollectionHandlers({
  requireCurrentUser,
  findUserByEmail: (email) => prisma.user.findUnique({ where: { email }, select: { id: true } }),
  async createUser(input) {
    return prisma.user.create({
      data: {
        email: input.email,
        firstName: input.firstName,
        lastName: input.lastName,
        phone: input.phone,
        role: input.role as UserRole,
        password: input.passwordHash,
        isActive: input.isActive,
      },
      select: userRequisiteSelect,
    })
  },
  writeSecurityAudit,
  hashPassword,
})

export const GET = async (request: Request) => {
  const currentUser = await requireCurrentUser(request)
  if (!currentUser) return unauthorized()
  try {
    assertAdminAccountManager(currentUser)
  } catch (error) {
    if (error instanceof ForbiddenAccountManagementError) return forbidden()
    throw error
  }
  const users = await prisma.user.findMany({
    orderBy: { createdAt: "desc" },
    select: userRequisiteSelect,
  })
  const bound = users.length
    ? await prisma.premise.findMany({
        where: { tenantId: { in: users.map((user) => user.id) } },
        select: { id: true, tenantId: true },
      })
    : []
  const premiseByTenant = new Map(
    bound.flatMap((row) => (row.tenantId ? [[row.tenantId, row.id] as const] : [])),
  )
  return NextResponse.json({
    users: users.map((user) => serializeUser({ ...user, premiseId: premiseByTenant.get(user.id) ?? null })),
  })
}

export const POST = production.POST

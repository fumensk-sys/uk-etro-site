import { cookies } from "next/headers"
import { prisma } from "@/lib/prisma"
import { SESSION_COOKIE_NAME } from "@/lib/auth"
import { readSessionFromCookieValue, readSessionFromRequest } from "@/lib/auth/session-service"
import { isStaffRole } from "@/lib/role-policy"

export type ContractLookup = {
  contract: {
    findFirst: (args: {
      where: { premiseId: string; tenantId: string; status: "ACTIVE" }
      select: { id: true }
    }) => Promise<{ id: string } | null>
  }
}

const userSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  role: true,
  isActive: true,
  departmentId: true,
} as const

async function loadActiveUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: userSelect,
  })

  if (!user || !user.isActive) return null
  return user
}

export async function getCurrentUserFromRequest(request: Request) {
  const principal = await readSessionFromRequest(request)
  if (!principal) return null
  return loadActiveUser(principal.userId)
}

export async function requireCurrentUser(request: Request) {
  return getCurrentUserFromRequest(request)
}

export async function canAuthorCreateRequestOnPremise(
  db: ContractLookup,
  author: { id: string; role: string },
  premise: { id: string; landlordId: string | null },
): Promise<boolean> {
  if (isStaffRole(author.role)) return true
  if (author.role === "LANDLORD") return premise.landlordId === author.id
  return Boolean(await db.contract.findFirst({
    where: { premiseId: premise.id, tenantId: author.id, status: "ACTIVE" },
    select: { id: true },
  }))
}

export async function getCurrentUserFromCookies() {
  const cookieStore = await cookies()
  const cookieValue = cookieStore.get(SESSION_COOKIE_NAME)?.value
  const principal = await readSessionFromCookieValue(cookieValue)
  if (!principal) return null
  return loadActiveUser(principal.userId)
}

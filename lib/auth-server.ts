import { cookies } from "next/headers"
import { prisma } from "@/lib/prisma"
import { getTokenFromHeaders, verifyToken } from "@/lib/auth"

export type ContractLookup = {
  contract: {
    findFirst: (args: {
      where: { premiseId: string; tenantId: string; status: "ACTIVE" }
      select: { id: true }
    }) => Promise<{ id: string } | null>
  }
}

export async function getCurrentUserFromRequest(request: Request) {
  const token = getTokenFromHeaders(request.headers)

  if (!token) return null

  const payload = verifyToken(token)

  if (!payload) return null

  return prisma.user.findUnique({
    where: { id: payload.userId },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      role: true,
      isActive: true,
    },
  })
}

export async function requireCurrentUser(request: Request) {
  const user = await getCurrentUserFromRequest(request)

  if (!user || !user.isActive) {
    return null
  }

  return user
}

export async function canAuthorCreateRequestOnPremise(
  db: ContractLookup,
  author: { id: string; role: string },
  premise: { id: string; landlordId: string },
): Promise<boolean> {
  if (author.role === "ADMIN" || author.role === "EMPLOYEE") return true
  if (author.role === "LANDLORD") return premise.landlordId === author.id
  return Boolean(await db.contract.findFirst({
    where: { premiseId: premise.id, tenantId: author.id, status: "ACTIVE" },
    select: { id: true },
  }))
}

export async function getCurrentUserFromCookies() {
  const cookieStore = await cookies()
  const token = cookieStore.get("auth_token")?.value

  if (!token) return null

  const payload = verifyToken(token)

  if (!payload) return null

  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      role: true,
      isActive: true,
    },
  })

  if (!user || !user.isActive) return null

  return user
}

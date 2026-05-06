import { cookies } from "next/headers"
import { prisma } from "@/lib/prisma"
import { getTokenFromHeaders, verifyToken } from "@/lib/auth"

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

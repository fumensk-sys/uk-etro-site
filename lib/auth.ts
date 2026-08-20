import type { UserRole } from "@prisma/client"
import bcrypt from "bcrypt"
import jwt from "jsonwebtoken"

export const AUTH_COOKIE_NAME = "auth_token"
const ACCESS_TOKEN_TTL = "7d"
const DEV_JWT_SECRET_FALLBACK = "dev-jwt-secret-change-me"

export type AuthTokenPayload = {
  userId: string
  role: UserRole
}

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim()

  if (secret) return secret

  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET is not set. Refusing to start in production without an explicit secret.")
  }

  return DEV_JWT_SECRET_FALLBACK
}

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 10)
}

export async function comparePassword(password: string, hash: string) {
  if (!hash.startsWith("$2")) {
    // Support demo users created before password hashing was introduced.
    return password === hash
  }

  return bcrypt.compare(password, hash)
}

export function generateAccessToken(user: AuthTokenPayload) {
  return jwt.sign(user, getJwtSecret(), {
    expiresIn: ACCESS_TOKEN_TTL,
  })
}

export function verifyToken(token: string) {
  try {
    const decoded = jwt.verify(token, getJwtSecret())

    if (
      typeof decoded !== "object" ||
      decoded === null ||
      typeof decoded.userId !== "string" ||
      typeof decoded.role !== "string"
    ) {
      return null
    }

    return {
      userId: decoded.userId,
      role: decoded.role as UserRole,
    }
  } catch {
    return null
  }
}

export function getDefaultRouteForRole(role: UserRole) {
  if (role === "ADMIN") return "/admin"
  if (role === "LANDLORD") return "/landlord"
  if (role === "TENANT") return "/dashboard"
  if (role === "LEAD") return "/login"
  return "/login"
}

export function getTokenFromCookieHeader(cookieHeader?: string | null) {
  if (!cookieHeader) return null

  const parts = cookieHeader.split(";").map((part) => part.trim())
  const authCookie = parts.find((part) => part.startsWith(`${AUTH_COOKIE_NAME}=`))

  if (!authCookie) return null

  return decodeURIComponent(authCookie.slice(`${AUTH_COOKIE_NAME}=`.length))
}

export function getTokenFromHeaders(headers: Headers) {
  const authHeader = headers.get("authorization")

  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice("Bearer ".length).trim()
  }

  return getTokenFromCookieHeader(headers.get("cookie"))
}

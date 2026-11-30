import type { UserRole } from "@prisma/client"
import bcrypt from "bcrypt"

import { homeRouteForRole } from "@/lib/role-policy"

import {
  isSupportedAuthRole,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  type SupportedAuthRole,
} from "./auth/session-service"

export { isSupportedAuthRole, SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS, type SupportedAuthRole }
export const AUTH_COOKIE_NAME = SESSION_COOKIE_NAME
export const DUMMY_PASSWORD_HASH =
  "$2b$10$LENBF8.DZX9LPpVYQ/ZMj.s9zj4a8Ii5m681EHGyTBxbJulDgwqKG"

export type AuthLookupUser = {
  id: string
  password: string
  isActive: boolean
  role: string
  sessionVersion: number
}

export type PasswordVerifier = {
  compare(password: string, hash: string): Promise<boolean>
}

const defaultPasswordVerifier: PasswordVerifier = {
  compare(password, hash) {
    return comparePassword(password, hash)
  },
}

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 10)
}

export async function comparePassword(password: string, hash: string) {
  if (!hash.startsWith("$2")) {
    return false
  }

  return bcrypt.compare(password, hash)
}

export async function authenticate(
  lookup: { user: AuthLookupUser | null },
  password: string,
  passwordVerifier: PasswordVerifier = defaultPasswordVerifier,
): Promise<AuthLookupUser | null> {
  const user = lookup.user
  const supported = Boolean(user && user.isActive && isSupportedAuthRole(user.role))
  const hash = supported && user ? user.password : DUMMY_PASSWORD_HASH
  const matches = await passwordVerifier.compare(password, hash)

  if (!matches || !supported || !user) {
    return null
  }

  return user
}

export function getDefaultRouteForRole(role: UserRole | string, env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env) {
  return homeRouteForRole(role, env)
}

export function getSessionCookieValue(cookieHeader?: string | null) {
  if (!cookieHeader) return null

  const parts = cookieHeader.split(";").map((part) => part.trim())
  const sessionCookie = parts.find((part) => part.startsWith(`${SESSION_COOKIE_NAME}=`))

  if (!sessionCookie) return null

  return decodeURIComponent(sessionCookie.slice(`${SESSION_COOKIE_NAME}=`.length))
}

export function getSessionCookieOptions() {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  }
}

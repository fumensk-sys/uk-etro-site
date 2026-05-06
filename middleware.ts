import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { getPublicOrigin } from "@/lib/public-url"

const AUTH_COOKIE_NAME = "auth_token"
const JWT_SECRET = process.env.JWT_SECRET || "dev-jwt-secret-change-me"

type MiddlewareTokenPayload = {
  userId: string
  role: "ADMIN" | "TENANT" | "LANDLORD" | "EMPLOYEE" | "LEAD"
  exp?: number
}

function getTokenFromRequest(request: NextRequest) {
  const cookieToken = request.cookies.get(AUTH_COOKIE_NAME)?.value

  if (cookieToken) return cookieToken

  const authHeader = request.headers.get("authorization")

  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice("Bearer ".length).trim()
  }

  return null
}

function decodeBase64Url(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/")
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")
  const binary = atob(padded)
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

async function verifyTokenInMiddleware(token: string): Promise<MiddlewareTokenPayload | null> {
  try {
    const [encodedHeader, encodedPayload, encodedSignature] = token.split(".")

    if (!encodedHeader || !encodedPayload || !encodedSignature) {
      return null
    }

    const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(encodedHeader))) as {
      alg?: string
    }

    if (header.alg !== "HS256") {
      return null
    }

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(JWT_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    )

    const signatureIsValid = await crypto.subtle.verify(
      "HMAC",
      key,
      decodeBase64Url(encodedSignature),
      new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`)
    )

    if (!signatureIsValid) {
      return null
    }

    const payload = JSON.parse(
      new TextDecoder().decode(decodeBase64Url(encodedPayload))
    ) as MiddlewareTokenPayload

    if (
      typeof payload.userId !== "string" ||
      typeof payload.role !== "string"
    ) {
      return null
    }

    if (payload.exp && payload.exp * 1000 < Date.now()) {
      return null
    }

    return payload
  } catch {
    return null
  }
}

function hasRouteAccess(pathname: string, role: MiddlewareTokenPayload["role"]) {
  if (role === "ADMIN") return true
  if (role === "TENANT") return pathname.startsWith("/dashboard")
  if (role === "LANDLORD") return pathname.startsWith("/landlord")
  return false
}

function redirectToLogin(request: NextRequest) {
  const loginUrl = new URL("/login", getPublicOrigin(request))
  loginUrl.searchParams.set("next", request.nextUrl.pathname)
  return NextResponse.redirect(loginUrl)
}

export default async function middleware(request: NextRequest) {
  const token = getTokenFromRequest(request)

  if (!token) {
    return redirectToLogin(request)
  }

  const payload = await verifyTokenInMiddleware(token)

  if (!payload || !hasRouteAccess(request.nextUrl.pathname, payload.role)) {
    const response = redirectToLogin(request)
    response.cookies.set({
      name: AUTH_COOKIE_NAME,
      value: "",
      httpOnly: true,
      sameSite: "lax",
      secure: new URL(request.url).protocol === "https:",
      path: "/",
      maxAge: 0,
    })
    return response
  }

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set("x-user-id", payload.userId)
  requestHeaders.set("x-user-role", payload.role)

  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  })
}

export const config = {
  matcher: ["/dashboard/:path*", "/admin/:path*", "/landlord/:path*"],
}

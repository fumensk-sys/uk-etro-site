import { NextResponse } from "next/server"
import { AUTH_COOKIE_NAME } from "@/lib/auth"
import { getPublicOrigin } from "@/lib/public-url"

export async function GET(request: Request) {
  const response = NextResponse.redirect(new URL("/login", getPublicOrigin(request)))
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

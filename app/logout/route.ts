import { NextResponse } from "next/server"
import { getPublicOrigin } from "@/lib/public-url"

export async function GET(request: Request) {
  return NextResponse.redirect(new URL("/login", getPublicOrigin(request)))
}

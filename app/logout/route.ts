import { logoutRedirect, revokeCurrentSession } from "@/lib/auth/logout-response"

export async function GET(request: Request) {
  await revokeCurrentSession(request)
  return logoutRedirect(request)
}

export async function POST(request: Request) {
  await revokeCurrentSession(request)
  return logoutRedirect(request)
}

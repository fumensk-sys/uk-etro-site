import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getAuthenticatedLoginRedirect, safeNextPath } from "@/lib/auth/login-redirect"
import { LoginClient } from "./login-client"

export const metadata: Metadata = {
  title: "Вход в личный кабинет",
  description: "Вход в личный кабинет арендатора, арендодателя и управляющей компании УК ЭТРО.",
  robots: { index: false },
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const currentUser = await getCurrentUserFromCookies()
  if (currentUser) {
    const { next } = await searchParams
    redirect(safeNextPath(next, currentUser.role) ?? getAuthenticatedLoginRedirect(currentUser.role))
  }
  return <LoginClient />
}

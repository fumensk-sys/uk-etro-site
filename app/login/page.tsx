import type { Metadata } from "next"
import { LoginClient } from "./login-client"

export const metadata: Metadata = {
  title: "Вход в личный кабинет",
  description: "Вход в личный кабинет арендатора, арендодателя и управляющей компании УК ЭТРО.",
  robots: { index: false },
}

export default function LoginPage() {
  return <LoginClient />
}

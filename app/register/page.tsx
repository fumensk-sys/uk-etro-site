import type { Metadata } from "next"
import { Suspense } from "react"
import { RegisterClient } from "./register-client"

export const metadata: Metadata = {
  title: "Заявка на аренду",
  description:
    "Оставьте заявку на аренду коммерческого помещения и получите доступ в личный кабинет арендатора ООО «УК ЭТРО».",
  robots: { index: false },
}

export default function RegisterPage() {
  return (
    <Suspense>
      <RegisterClient />
    </Suspense>
  )
}

import type { Metadata } from "next"
import { Suspense } from "react"
import { ContactsClient } from "./contacts-client"

export const metadata: Metadata = {
  title: "Контакты",
  description:
    "Контакты управляющей компании ETRO: телефон, email, адрес офиса в Новосибирске и форма обратной связи.",
}

export default function ContactsPage() {
  return (
    <Suspense>
      <ContactsClient />
    </Suspense>
  )
}

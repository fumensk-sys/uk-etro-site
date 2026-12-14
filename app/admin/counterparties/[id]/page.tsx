import { notFound } from "next/navigation"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { LEASE_REGISTRY_ROLES } from "@/lib/leases/routes"
import { canReadMail } from "@/lib/mail/read/service"
import { CounterpartyCard, type CounterpartyTab } from "./counterparty-card"

export const dynamic = "force-dynamic"

const TABS: CounterpartyTab[] = ["details", "contracts", "mail", "edo"]

/** Карточка контрагента: реквизиты, договоры с помещениями и документами, переписка (ТЗ 3.6.4, 3.8). */
export default async function CounterpartyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ tab?: string }>
}) {
  const user = await getCurrentUserFromCookies()
  if (!user || !(LEASE_REGISTRY_ROLES as readonly string[]).includes(user.role)) notFound()
  const { id } = await params
  const { tab } = await searchParams
  const mailEnabled = getCapability("mail").enabled && canReadMail(user.role)
  const edoEnabled = getCapability("edoSbis").enabled
  const requested = TABS.find((item) => item === tab)
  const initialTab =
    (requested === "mail" && !mailEnabled) || (requested === "edo" && !edoEnabled)
      ? "details"
      : (requested ?? "details")
  return (
    <CounterpartyCard
      id={id}
      mailEnabled={mailEnabled}
      edoEnabled={edoEnabled}
      initialTab={initialTab}
      canDeleteMail={user.role === "ADMIN"}
      canCreateTenantAccount={user.role === "ADMIN"}
    />
  )
}

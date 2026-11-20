import { notFound } from "next/navigation"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { LEASE_REGISTRY_ROLES } from "@/lib/leases/routes"
import { CounterpartiesClient } from "./counterparties-client"

export const dynamic = "force-dynamic"

/** Реестр контрагентов из 1С (ТЗ 3.8): только чтение, ADMIN и договорной отдел; остальным раздела нет. */
export default async function CounterpartiesPage() {
  const user = await getCurrentUserFromCookies()
  if (!user || !(LEASE_REGISTRY_ROLES as readonly string[]).includes(user.role)) notFound()
  return <CounterpartiesClient />
}

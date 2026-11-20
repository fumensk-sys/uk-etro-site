import { STAFF_ROLES } from "@/lib/billing/access"
import { requireMeterScreen } from "@/lib/billing/page-access"
import { MetersClient } from "./meters-client"

export const dynamic = "force-dynamic"

/** Приборы учёта (ТЗ 3.5.1–3.5.2): реестр, ввод показаний с фото и проверка. */
export default async function AdminMetersPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const access = await requireMeterScreen(STAFF_ROLES)
  const { tab } = await searchParams
  return <MetersClient access={access} initialTab={tab === "queue" ? "queue" : "registry"} />
}

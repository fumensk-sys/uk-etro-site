import { BILLING_VIEW_ROLES } from "@/lib/billing/access"
import { requireMeterScreen } from "@/lib/billing/page-access"
import { TariffsClient } from "./tariffs-client"

export const dynamic = "force-dynamic"

/** Тарифы (ТЗ 3.5.3): цена за единицу ресурса со сроками действия; исправление — новая версия. */
export default async function AdminTariffsPage() {
  const access = await requireMeterScreen(BILLING_VIEW_ROLES)
  return <TariffsClient access={access} />
}

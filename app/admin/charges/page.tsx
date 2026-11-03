import { BILLING_VIEW_ROLES } from "@/lib/billing/access"
import { requireMeterScreen } from "@/lib/billing/page-access"
import { ChargesClient } from "./charges-client"

export const dynamic = "force-dynamic"

/** Начисления (ТЗ 3.5.4): расчёты по зданию за период с версиями, подтверждение и выгрузка. */
export default async function AdminChargesPage() {
  const access = await requireMeterScreen(BILLING_VIEW_ROLES)
  return <ChargesClient access={access} />
}

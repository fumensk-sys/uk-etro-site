import { BILLING_VIEW_ROLES } from "@/lib/billing/access"
import { requireMeterScreen } from "@/lib/billing/page-access"
import { RunClient } from "./run-client"

export const dynamic = "force-dynamic"

/** Расчёт начислений: строки по помещениям с показаниями и тарифами, причины без начисления. */
export default async function AdminChargeRunPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requireMeterScreen(BILLING_VIEW_ROLES)
  const { id } = await params
  return <RunClient access={access} runId={id} />
}

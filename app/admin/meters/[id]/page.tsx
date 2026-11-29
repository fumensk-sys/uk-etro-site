import { STAFF_ROLES } from "@/lib/billing/access"
import { requireMeterScreen } from "@/lib/billing/page-access"
import { MeterCardClient } from "./meter-card-client"

export const dynamic = "force-dynamic"

/** Карточка прибора: показания с историей исправлений, расход за период, замены и доли. */
export default async function AdminMeterPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requireMeterScreen(STAFF_ROLES)
  const { id } = await params
  return <MeterCardClient access={access} meterId={id} />
}

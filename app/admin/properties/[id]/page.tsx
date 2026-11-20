import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { canHandleAvailability } from "@/lib/premises/access"
import { PropertyAvailabilityPanel } from "./property-availability"

export const dynamic = "force-dynamic"

/** Карточка помещения: доступность и публичная видимость (ТЗ 3.7); редактор объекта остаётся в списке «Объекты». */
export default async function AdminPropertyCardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await getCurrentUserFromCookies()
  const enabled = getCapability("premiseAvailability").enabled && Boolean(user) && (await canHandleAvailability(user!))
  return <PropertyAvailabilityPanel id={id} enabled={enabled} canManage={user?.role === "ADMIN"} />
}

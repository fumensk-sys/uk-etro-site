import { notFound } from "next/navigation"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { canHandleAvailability } from "@/lib/premises/access"
import { canManageRentalDesk } from "@/lib/role-policy"
import { AvailabilityClient } from "./availability-client"

export const dynamic = "force-dynamic"

/** Доступность помещений (ТЗ 3.7): что видно на сайте, когда освобождается, готовность. */
export default async function AdminAvailabilityPage({ searchParams }: { searchParams: Promise<{ premise?: string }> }) {
  if (!getCapability("premiseAvailability").enabled) notFound()
  const user = await getCurrentUserFromCookies()
  if (!user || !(await canHandleAvailability(user))) notFound()
  const { premise } = await searchParams
  return (
    <AvailabilityClient
      canManage={user.role === "ADMIN"}
      canOpenProperty={canManageRentalDesk(user.role)}
      focusId={typeof premise === "string" ? premise : null}
    />
  )
}

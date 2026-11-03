import { notFound } from "next/navigation"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { AvailabilityClient } from "./availability-client"

export const dynamic = "force-dynamic"

const VIEW_ROLES = new Set(["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"])

/** Доступность помещений (ТЗ 3.7): что видно на сайте, когда освобождается, готовность. */
export default async function AdminAvailabilityPage({ searchParams }: { searchParams: Promise<{ premise?: string }> }) {
  if (!getCapability("premiseAvailability").enabled) notFound()
  const user = await getCurrentUserFromCookies()
  if (!user || !VIEW_ROLES.has(user.role)) notFound()
  const { premise } = await searchParams
  return <AvailabilityClient canManage={user.role === "ADMIN"} focusId={typeof premise === "string" ? premise : null} />
}

import { notFound } from "next/navigation"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { EDO_STAFF_ROLES } from "@/lib/edo/sbis/routes"
import { EdoWorkspace } from "./edo-workspace"

export const dynamic = "force-dynamic"

export default async function AdminEdoPage() {
  if (!getCapability("edoSbis").enabled) notFound()
  const user = await getCurrentUserFromCookies()
  if (!user || !(EDO_STAFF_ROLES as readonly string[]).includes(user.role)) notFound()

  return <EdoWorkspace isAdmin={user.role === "ADMIN"} />
}

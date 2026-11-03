import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { isCabinetRole } from "@/lib/auth/login-redirect"
import { canOpenPage } from "@/lib/stage1-surface"
import { AdminDashboard } from "./admin-dashboard"
import { ADMIN_TILES } from "./admin-tiles"

export default async function AdminDashboardPage() {
  const currentUser = await getCurrentUserFromCookies()
  const role = currentUser && isCabinetRole(currentUser.role) ? currentUser.role : null
  const linkHrefs = [...new Set(ADMIN_TILES.map((tile) => tile.href))].filter((href) => canOpenPage(href, role))
  return <AdminDashboard linkHrefs={linkHrefs} />
}

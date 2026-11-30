import { NextResponse } from "next/server"
import { buildAdminOverview, type AdminOverview } from "@/lib/admin-overview"
import { isStaffRole } from "@/lib/role-policy"

const noStore = { "Cache-Control": "no-store" }

export function createAdminOverviewHandler(deps: {
  requireUser: (request: Request) => Promise<{ id: string; role: string; departmentId?: string | null } | null>
  loadOverview: (user: { id: string; role: string; departmentId: string | null }) => Promise<AdminOverview>
}) {
  return async function GET(request: Request): Promise<NextResponse> {
    const user = await deps.requireUser(request)
    if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore })
    if (!isStaffRole(user.role) || user.role === "EMPLOYEE") {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    const overview = await deps.loadOverview({ id: user.id, role: user.role, departmentId: user.departmentId ?? null })
    // Не администратору показываются цифры его зоны: заявки, которые он видит. Склад, документы — только администратору.
    return NextResponse.json({ overview, scope: user.role === "ADMIN" ? "company" : "own" }, { headers: noStore })
  }
}

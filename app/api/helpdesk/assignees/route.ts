import { NextResponse } from "next/server"
import { loadRequestScope } from "@/lib/access/requests"
import { requireCurrentUser } from "@/lib/auth-server"
import { canAssignRequests, listAssignableUsers, listFilterDepartments } from "@/lib/requests/assignees"
import { requireCapability } from "@/lib/route-guards"

const noStore = { "Cache-Control": "no-store" }

// Исполнители и подразделения для доски заявок и форм «Создать задачу» / «Назначить / срок».
// Администратору — все активные, руководителю подразделения — его подразделения. Полный список
// пользователей (/api/users) и подразделений (/api/departments) остаётся закрытым для всех, кроме администратора.
export async function GET(request: Request) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)
  if (!user) return NextResponse.json({ error: "Требуется авторизация." }, { status: 401, headers: noStore })
  if (!canAssignRequests(user.role)) {
    return NextResponse.json({ error: "Доступ запрещен." }, { status: 403, headers: noStore })
  }

  const actor = { id: user.id, role: user.role, departmentId: user.departmentId ?? null }
  const scope = await loadRequestScope(actor)
  const [assignees, departments] = await Promise.all([
    listAssignableUsers(actor, scope.managedDepartmentIds),
    listFilterDepartments(actor, scope.managedDepartmentIds),
  ])
  return NextResponse.json({ assignees, departments }, { headers: noStore })
}

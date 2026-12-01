import { NextResponse } from "next/server"
import { loadRequestScope } from "@/lib/access/requests"
import { requireCurrentUser } from "@/lib/auth-server"
import { canAssignRequests, listAssignableUsers } from "@/lib/requests/assignees"
import { requireCapability } from "@/lib/route-guards"

const noStore = { "Cache-Control": "no-store" }

// Исполнители для форм «Создать задачу» и «Назначить / срок»: активные сотрудники и руководители.
// Администратору — все, руководителю подразделения — его подразделение. Полный список пользователей
// (/api/users) остаётся закрытым для всех, кроме администратора.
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
  const assignees = await listAssignableUsers(actor, scope.managedDepartmentIds)
  return NextResponse.json({ assignees }, { headers: noStore })
}

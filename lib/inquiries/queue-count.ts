import { prisma } from "@/lib/prisma"
import { managedDepartmentIds } from "@/lib/access/departments"
import { inquiryAccessWhere } from "./access"

/**
 * Число неразобранных обращений (статус «Новое») в зоне видимости сотрудника.
 * Считается по тому же правилу, что и список /admin/inquiries, поэтому бейдж в меню
 * не показывает чужие обращения. Ошибка БД не ломает меню: бейдж просто скрыт.
 */
export async function countNewInquiries(user: {
  id: string
  role: string
  departmentId: string | null
}): Promise<number> {
  try {
    const managed =
      user.role === "DEPT_HEAD"
        ? await managedDepartmentIds({ id: user.id, role: user.role, departmentId: user.departmentId })
        : []
    const where = inquiryAccessWhere({
      id: user.id,
      role: user.role,
      departmentId: user.departmentId,
      managedDepartmentIds: managed,
    })
    if (!where) return 0
    return await prisma.lead.count({ where: { AND: [where, { status: "NEW" }] } })
  } catch {
    return 0
  }
}

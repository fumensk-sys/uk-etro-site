import type { UserRole } from "@prisma/client"
import { prisma } from "@/lib/prisma"

// Исполнителем заявки бывают только сотрудники и руководители подразделений: договорный отдел,
// администратор и арендатор в списке назначения не показываются и назначены быть не могут.
export const ASSIGNEE_ROLES: readonly UserRole[] = ["EMPLOYEE", "DEPT_HEAD"]

export type AssigneeActor = { id: string; role: string; departmentId: string | null }

export type AssigneeOption = { id: string; name: string; role: UserRole; departmentId: string | null }
export type FilterDepartmentOption = { id: string; name: string }

type AssigneesDb = {
  department: {
    findMany(args: {
      where: object
      select: Record<string, boolean>
      orderBy?: object[]
    }): Promise<Array<{ id?: string; name?: string; headId?: string | null; deputyId?: string | null }>>
  }
  user: {
    findMany(args: {
      where: object
      select: { id: true; firstName: true; lastName: true; role: true; departmentId: true }
      orderBy: object[]
    }): Promise<Array<{ id: string; firstName: string; lastName: string; role: UserRole; departmentId: string | null }>>
  }
}

/** Кто вообще вправе назначать исполнителей: администратор и руководитель подразделения. */
export function canAssignRequests(role: string): boolean {
  return role === "ADMIN" || role === "DEPT_HEAD"
}

/**
 * Активные сотрудники и руководители, которым actor вправе поручить заявку: администратору —
 * все, руководителю — люди его подразделений (включая руководителей и заместителей) и он сам.
 */
export async function listAssignableUsers(
  actor: AssigneeActor,
  managedDepartmentIds: readonly string[],
  db: AssigneesDb = prisma as unknown as AssigneesDb,
): Promise<AssigneeOption[]> {
  if (!canAssignRequests(actor.role)) return []
  const where: Record<string, unknown> = { isActive: true, role: { in: [...ASSIGNEE_ROLES] } }
  if (actor.role !== "ADMIN") {
    const leaders = managedDepartmentIds.length
      ? await db.department.findMany({ where: { id: { in: [...managedDepartmentIds] } }, select: { headId: true, deputyId: true } })
      : []
    const leaderIds = leaders.flatMap((row) => [row.headId, row.deputyId]).filter((id): id is string => Boolean(id))
    where.OR = [
      { id: actor.id },
      ...(managedDepartmentIds.length ? [{ departmentId: { in: [...managedDepartmentIds] } }] : []),
      ...(leaderIds.length ? [{ id: { in: leaderIds } }] : []),
    ]
  }
  const rows = await db.user.findMany({
    where,
    select: { id: true, firstName: true, lastName: true, role: true, departmentId: true },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
  })
  return rows.map((row) => ({
    id: row.id,
    name: `${row.firstName} ${row.lastName}`.trim(),
    role: row.role,
    departmentId: row.departmentId,
  }))
}

export async function canAssignTo(
  actor: AssigneeActor,
  managedDepartmentIds: readonly string[],
  assigneeId: string,
  db?: AssigneesDb,
): Promise<boolean> {
  const options = await listAssignableUsers(actor, managedDepartmentIds, db)
  return options.some((option) => option.id === assigneeId)
}

/**
 * Активные подразделения для фильтра доски заявок:
 * администратору — все активные, руководителю — только подразделения в его области видимости.
 */
export async function listFilterDepartments(
  actor: AssigneeActor,
  managedDepartmentIds: readonly string[],
  db: AssigneesDb = prisma as unknown as AssigneesDb,
): Promise<FilterDepartmentOption[]> {
  if (!canAssignRequests(actor.role)) return []
  if (actor.role !== "ADMIN" && managedDepartmentIds.length === 0) return []
  const where: Record<string, unknown> =
    actor.role === "ADMIN"
      ? { isActive: true }
      : { isActive: true, id: { in: [...managedDepartmentIds] } }
  const rows = await db.department.findMany({
    where,
    select: { id: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  })
  return rows
    .filter((row): row is { id: string; name: string } => Boolean(row.id && row.name))
    .map((row) => ({ id: row.id, name: row.name }))
}

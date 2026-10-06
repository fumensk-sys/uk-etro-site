import type { UserRole } from "@prisma/client"
import { prisma } from "@/lib/prisma"

// Помощники подразделений (контракт платформы, раздел 2). Полный Actor и assertCanAccess — PR-3.
export type DepartmentActor = { id: string; role: string; departmentId: string | null }

type DepartmentsDb = {
  department: {
    findMany(args: {
      where: object
      select: { id: true }
    }): Promise<Array<{ id: string }>>
    findUnique(args: {
      where: { id: string }
      select: { headId: true; deputyId: true }
    }): Promise<{ headId: string | null; deputyId: string | null } | null>
  }
  user: {
    findMany(args: {
      where: object
      select: { id: true; role: true }
    }): Promise<Array<{ id: string; role: UserRole }>>
  }
}

// Подразделения, которыми актор руководит: руководитель, замещающий или DEPT_HEAD в своём.
export async function managedDepartmentIds(actor: DepartmentActor, db: DepartmentsDb = prisma): Promise<string[]> {
  const or: object[] = [{ headId: actor.id }, { deputyId: actor.id }]
  if (actor.role === "DEPT_HEAD" && actor.departmentId) or.push({ id: actor.departmentId })
  const rows = await db.department.findMany({ where: { isActive: true, OR: or }, select: { id: true } })
  return [...new Set(rows.map((row) => row.id))]
}

export async function departmentHeads(
  departmentId: string,
  db: DepartmentsDb = prisma,
): Promise<{ headId: string | null; deputyId: string | null }> {
  const row = await db.department.findUnique({ where: { id: departmentId }, select: { headId: true, deputyId: true } })
  return { headId: row?.headId ?? null, deputyId: row?.deputyId ?? null }
}

export async function departmentMembers(
  departmentId: string,
  opts: { roles?: UserRole[] } = {},
  db: DepartmentsDb = prisma,
): Promise<Array<{ id: string; role: UserRole }>> {
  return db.user.findMany({
    where: { departmentId, isActive: true, ...(opts.roles ? { role: { in: opts.roles } } : {}) },
    select: { id: true, role: true },
  })
}

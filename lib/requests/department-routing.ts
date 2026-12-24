import type { DepartmentKind } from "@prisma/client"
import { prisma } from "@/lib/prisma"

/**
 * Какому подразделению принадлежит заявка. В схеме у вида работ нет ссылки на подразделение, поэтому
 * привязка выводится из категории: сантехника, электрика, обход, ТО, вентиляция и общие вопросы — эксплуатация;
 * клининг — клининговая служба; охрана — служба безопасности; документы — договорной отдел. Подразделение
 * подбирается по типу из справочника «Подразделения» (/admin/departments).
 */
const CATEGORY_KIND: Record<string, DepartmentKind> = {
  CLEANING: "CLEANING",
  SECURITY: "SECURITY",
  DOCUMENTS: "CONTRACTS",
}

const KNOWN_CATEGORIES = [
  "PLUMBING",
  "ELECTRICAL",
  "CONSTRUCTION",
  "CLEANING",
  "SECURITY",
  "VENTILATION",
  "GENERAL",
  "DOCUMENTS",
  "OTHER",
  "INSPECTION",
  "MAINTENANCE",
] as const

export function departmentKindForCategory(type: string | null | undefined): DepartmentKind {
  return CATEGORY_KIND[(type ?? "").trim().toUpperCase()] ?? "MAINTENANCE"
}

/** Значения Request.type, которые относятся к подразделениям этих типов (в обоих регистрах: тип хранится строкой). */
export function categoriesForKinds(kinds: readonly DepartmentKind[]): string[] {
  const wanted = new Set(kinds)
  const result = new Set<string>()
  for (const category of KNOWN_CATEGORIES) {
    if (wanted.has(departmentKindForCategory(category))) {
      result.add(category)
      result.add(category.toLowerCase())
    }
  }
  return [...result]
}

type RoutingDb = {
  department: {
    findMany(args: {
      where: object
      select: { id: true; headId: true }
      orderBy: object[]
    }): Promise<Array<{ id: string; headId: string | null }>>
    findFirst(args: { where: object; select: { id: true }; orderBy: object[] }): Promise<{ id: string } | null>
  }
  user: {
    findUnique(args: { where: { id: string }; select: { departmentId: true } }): Promise<{ departmentId: string | null } | null>
  }
}

export type RoutingAuthor = { id: string; role: string; departmentId: string | null }

/** Подразделение, в котором работает сам сотрудник: основное или то, которым он руководит (заместитель). */
async function ownDepartment(author: RoutingAuthor, db: RoutingDb): Promise<string | null> {
  if (author.departmentId) return author.departmentId
  const led = await db.department.findFirst({
    where: { isActive: true, OR: [{ headId: author.id }, { deputyId: author.id }] },
    select: { id: true },
    orderBy: [{ createdAt: "asc" }],
  })
  return led?.id ?? null
}

export async function resolveRequestDepartment(
  input: { type: string | null | undefined; author: RoutingAuthor; assignedToId?: string | null },
  db: RoutingDb = prisma as unknown as RoutingDb,
): Promise<string | null> {
  const { author } = input
  if (author.role === "DEPT_HEAD" || author.role === "EMPLOYEE" || author.role === "CONTRACT_OFFICER") {
    const own = await ownDepartment(author, db)
    if (own) return own
  }
  if (input.assignedToId) {
    const assignee = await db.user.findUnique({ where: { id: input.assignedToId }, select: { departmentId: true } })
    if (assignee?.departmentId) return assignee.departmentId
  }
  const candidates = await db.department.findMany({
    where: { isActive: true, kind: departmentKindForCategory(input.type) },
    select: { id: true, headId: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })
  // Подразделение с руководителем: ему заявка дойдёт до согласования и назначения.
  return (candidates.find((department) => department.headId) ?? candidates[0])?.id ?? null
}

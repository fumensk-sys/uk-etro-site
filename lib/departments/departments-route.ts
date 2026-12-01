import { NextResponse } from "next/server"
import { z } from "zod"
import type { DepartmentKind } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { audit as writeAudit, type AuditEntry } from "@/lib/audit/log"
import { errorResponse } from "@/lib/api/errors"
import { getCapability } from "@/lib/capabilities"
import { isStaffRole } from "@/lib/role-policy"

// Справочник подразделений ТЗ 2.3 (контракт платформы, раздел 2). Ведёт только ADMIN.
// Подразделение не удаляется, а деактивируется (isActive = false).

export const DEPARTMENT_KINDS = [
  "MAINTENANCE",
  "CONTRACTS",
  "CLEANING",
  "SECURITY",
  "IT",
  "MANAGEMENT",
  "OTHER",
] as const satisfies readonly DepartmentKind[]

export const DEPARTMENT_KIND_LABELS: Record<DepartmentKind, string> = {
  MAINTENANCE: "Эксплуатация",
  CONTRACTS: "Договорной отдел",
  CLEANING: "Клининг",
  SECURITY: "Охрана",
  IT: "Интернет и связь",
  MANAGEMENT: "Руководство",
  OTHER: "Другое",
}

export type DepartmentRecord = {
  id: string
  name: string
  kind: DepartmentKind
  email: string | null
  headId: string | null
  deputyId: string | null
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

type DepartmentData = Partial<Omit<DepartmentRecord, "id" | "createdAt" | "updatedAt">>

type Actor = { id: string; role: string }

const optionalUserId = z.string().trim().min(1).nullable().optional()

const createSchema = z
  .object({
    name: z.string().trim().min(2, "Название не короче 2 символов").max(120),
    kind: z.enum(DEPARTMENT_KINDS),
    email: z.string().trim().email("Неверный адрес электронной почты").max(200).nullable().optional(),
    headId: optionalUserId,
    deputyId: optionalUserId,
  })
  .strict()

const updateSchema = createSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Нет полей для изменения")

function validationError(error: z.ZodError) {
  return errorResponse(400, "VALIDATION_ERROR", "Проверьте поля формы.", {
    details: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  })
}

export function serializeDepartment(row: DepartmentRecord) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    kindLabel: DEPARTMENT_KIND_LABELS[row.kind],
    email: row.email,
    headId: row.headId,
    deputyId: row.deputyId,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function auditFields(row: DepartmentRecord | DepartmentData) {
  return {
    name: row.name,
    kind: row.kind,
    email: row.email ?? null,
    headId: row.headId ?? null,
    deputyId: row.deputyId ?? null,
    isActive: row.isActive,
  }
}

export type DepartmentDeps = {
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  isEnabled: () => boolean
  listDepartments: () => Promise<DepartmentRecord[]>
  findDepartmentById: (id: string) => Promise<DepartmentRecord | null>
  findDepartmentByName: (name: string) => Promise<{ id: string } | null>
  findUserRole: (id: string) => Promise<{ role: string; isActive: boolean } | null>
  // Изменение и запись журнала — в одной транзакции.
  createDepartment: (data: DepartmentData, entry: (row: DepartmentRecord) => AuditEntry) => Promise<DepartmentRecord>
  updateDepartment: (
    id: string,
    data: DepartmentData,
    entry: (row: DepartmentRecord) => AuditEntry,
  ) => Promise<DepartmentRecord>
}

export function createDepartmentHandlers(deps: DepartmentDeps) {
  async function guard(request: Request): Promise<Actor | Response> {
    if (!deps.isEnabled()) return errorResponse(404, "FEATURE_DISABLED", "Раздел недоступен.")
    const actor = await deps.requireCurrentUser(request)
    if (!actor) return errorResponse(401, "UNAUTHORIZED", "Требуется авторизация.")
    if (actor.role !== "ADMIN") return errorResponse(403, "FORBIDDEN", "Доступ запрещён.")
    return actor
  }

  async function checkPeople(data: DepartmentData): Promise<Response | null> {
    for (const field of ["headId", "deputyId"] as const) {
      const id = data[field]
      if (!id) continue
      const user = await deps.findUserRole(id)
      if (!user || !user.isActive || !isStaffRole(user.role)) {
        const who = field === "headId" ? "Руководитель" : "Замещающий"
        return errorResponse(422, "INVALID_PERSON", `${who} должен быть активным сотрудником УК.`)
      }
    }
    if (data.headId && data.headId === data.deputyId) {
      return errorResponse(422, "INVALID_PERSON", "Руководитель и замещающий — разные люди.")
    }
    return null
  }

  async function readJson(request: Request): Promise<unknown> {
    try {
      return await request.json()
    } catch {
      return undefined
    }
  }

  async function GET(request: Request) {
    const actor = await guard(request)
    if (actor instanceof Response) return actor
    const rows = await deps.listDepartments()
    return NextResponse.json(
      { items: rows.map(serializeDepartment) },
      { headers: { "Cache-Control": "no-store" } },
    )
  }

  async function POST(request: Request) {
    const actor = await guard(request)
    if (actor instanceof Response) return actor
    const parsed = createSchema.safeParse(await readJson(request))
    if (!parsed.success) return validationError(parsed.error)
    const data: DepartmentData = { ...parsed.data, isActive: true }
    const clash = await deps.findDepartmentByName(parsed.data.name)
    if (clash) return errorResponse(409, "NAME_TAKEN", "Подразделение с таким названием уже есть.")
    const invalid = await checkPeople(data)
    if (invalid) return invalid
    const row = await deps.createDepartment(data, (created) => ({
      actorId: actor.id,
      action: "department.create",
      entity: "Department",
      entityId: created.id,
      after: auditFields(created),
    }))
    return NextResponse.json({ department: serializeDepartment(row) }, { status: 201 })
  }

  async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
    const actor = await guard(request)
    if (actor instanceof Response) return actor
    const { id } = await context.params
    const existing = await deps.findDepartmentById(id)
    if (!existing) return errorResponse(404, "NOT_FOUND", "Подразделение не найдено.")
    const parsed = updateSchema.safeParse(await readJson(request))
    if (!parsed.success) return validationError(parsed.error)
    const data: DepartmentData = parsed.data
    if (data.name && data.name !== existing.name) {
      const clash = await deps.findDepartmentByName(data.name)
      if (clash && clash.id !== id) {
        return errorResponse(409, "NAME_TAKEN", "Подразделение с таким названием уже есть.")
      }
    }
    // Проверяются только те люди, которых меняют: деактивация подразделения не должна упираться
    // в бывшего руководителя, который уже деактивирован.
    const changed: DepartmentData = {}
    if (data.headId !== undefined && data.headId !== existing.headId) changed.headId = data.headId
    if (data.deputyId !== undefined && data.deputyId !== existing.deputyId) changed.deputyId = data.deputyId
    if (changed.headId !== undefined || changed.deputyId !== undefined) {
      const invalid = await checkPeople({
        headId: changed.headId === undefined ? undefined : changed.headId,
        deputyId: changed.deputyId === undefined ? undefined : changed.deputyId,
      })
      if (invalid) return invalid
      const headId = data.headId === undefined ? existing.headId : data.headId
      const deputyId = data.deputyId === undefined ? existing.deputyId : data.deputyId
      if (headId && headId === deputyId) {
        return errorResponse(422, "INVALID_PERSON", "Руководитель и замещающий — разные люди.")
      }
    }
    const action =
      data.isActive === false && existing.isActive
        ? "department.deactivate"
        : data.isActive === true && !existing.isActive
          ? "department.activate"
          : "department.update"
    const row = await deps.updateDepartment(id, data, (updated) => ({
      actorId: actor.id,
      action,
      entity: "Department",
      entityId: id,
      before: auditFields(existing),
      after: auditFields(updated),
    }))
    return NextResponse.json({ department: serializeDepartment(row) })
  }

  return { GET, POST, PATCH }
}

const production = createDepartmentHandlers({
  requireCurrentUser,
  isEnabled: () => getCapability("departments").enabled,
  listDepartments: () => prisma.department.findMany({ orderBy: [{ isActive: "desc" }, { name: "asc" }] }),
  findDepartmentById: (id) => prisma.department.findUnique({ where: { id } }),
  findDepartmentByName: (name) =>
    prisma.department.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { id: true } }),
  findUserRole: (id) => prisma.user.findUnique({ where: { id }, select: { role: true, isActive: true } }),
  createDepartment: (data, entry) =>
    prisma.$transaction(async (tx) => {
      const row = await tx.department.create({
        data: {
          name: data.name ?? "",
          kind: data.kind ?? "OTHER",
          email: data.email ?? null,
          headId: data.headId ?? null,
          deputyId: data.deputyId ?? null,
          isActive: true,
        },
      })
      await writeAudit(entry(row), tx)
      return row
    }),
  updateDepartment: (id, data, entry) =>
    prisma.$transaction(async (tx) => {
      const row = await tx.department.update({ where: { id }, data })
      await writeAudit(entry(row), tx)
      return row
    }),
})

export const { GET, POST, PATCH } = production

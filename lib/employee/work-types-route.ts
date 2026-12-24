import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { audit as writeAudit, type AuditEntry } from "@/lib/audit/log"
import { errorResponse } from "@/lib/api/errors"
import { getCapability } from "@/lib/capabilities"
import { isStaffRole } from "@/lib/role-policy"

// Справочник видов работ ТЗ 3.2.4 (владелец: чат 3). Читает персонал УК (чат 2 выбирает вид работ
// при создании заявки), ведёт только ADMIN. Вид работ не удаляется, а деактивируется.

export type WorkTypeRecord = {
  id: string
  name: string
  category: string
  photosBeforeRequired: boolean
  photosAfterRequired: boolean
  slaHours: number | null
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

// Категории заявок из lib/labels.ts, к которым относятся работы на объекте.
export const WORK_TYPE_CATEGORIES = [
  "PLUMBING",
  "ELECTRICAL",
  "CONSTRUCTION",
  "VENTILATION",
  "CLEANING",
  "SECURITY",
  "INSPECTION",
  "MAINTENANCE",
  "GENERAL",
  "OTHER",
] as const

type WorkTypeData = Partial<Omit<WorkTypeRecord, "id" | "createdAt" | "updatedAt">>

type Actor = { id: string; role: string }

const createSchema = z
  .object({
    name: z.string().trim().min(2, "Название не короче 2 символов").max(120),
    category: z.enum(WORK_TYPE_CATEGORIES, { message: "Выберите категорию из списка" }),
    photosBeforeRequired: z.boolean().optional(),
    photosAfterRequired: z.boolean().optional(),
    slaHours: z.number().int().min(1, "Срок не меньше часа").max(24 * 90, "Срок не больше 90 дней").nullable().optional(),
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

export function serializeWorkType(row: WorkTypeRecord) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    photosBeforeRequired: row.photosBeforeRequired,
    photosAfterRequired: row.photosAfterRequired,
    slaHours: row.slaHours,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function auditFields(row: WorkTypeRecord | WorkTypeData) {
  return {
    name: row.name,
    category: row.category,
    photosBeforeRequired: row.photosBeforeRequired,
    photosAfterRequired: row.photosAfterRequired,
    slaHours: row.slaHours ?? null,
    isActive: row.isActive,
  }
}

export type WorkTypeDeps = {
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  isEnabled: () => boolean
  listWorkTypes: (options: { activeOnly: boolean }) => Promise<WorkTypeRecord[]>
  findWorkTypeById: (id: string) => Promise<WorkTypeRecord | null>
  findWorkTypeByName: (name: string) => Promise<{ id: string } | null>
  // Изменение и запись журнала — в одной транзакции.
  createWorkType: (data: WorkTypeData, entry: (row: WorkTypeRecord) => AuditEntry) => Promise<WorkTypeRecord>
  updateWorkType: (id: string, data: WorkTypeData, entry: (row: WorkTypeRecord) => AuditEntry) => Promise<WorkTypeRecord>
}

export function createWorkTypeHandlers(deps: WorkTypeDeps) {
  async function guard(request: Request, write: boolean): Promise<Actor | Response> {
    if (!deps.isEnabled()) return errorResponse(404, "FEATURE_DISABLED", "Раздел недоступен.")
    const actor = await deps.requireCurrentUser(request)
    if (!actor) return errorResponse(401, "UNAUTHORIZED", "Требуется авторизация.")
    const allowed = write ? actor.role === "ADMIN" : isStaffRole(actor.role)
    if (!allowed) return errorResponse(403, "FORBIDDEN", "Доступ запрещён.")
    return actor
  }

  async function readJson(request: Request): Promise<unknown> {
    try {
      return await request.json()
    } catch {
      return undefined
    }
  }

  async function nameTaken(name: string, exceptId?: string): Promise<boolean> {
    const clash = await deps.findWorkTypeByName(name)
    return Boolean(clash && clash.id !== exceptId)
  }

  async function GET(request: Request) {
    const actor = await guard(request, false)
    if (actor instanceof Response) return actor
    // Неактивные виды видит только администратор: остальным они не нужны для новых заявок.
    const all = actor.role === "ADMIN" && new URL(request.url).searchParams.get("all") === "1"
    const rows = await deps.listWorkTypes({ activeOnly: !all })
    return NextResponse.json({ items: rows.map(serializeWorkType) }, { headers: { "Cache-Control": "no-store" } })
  }

  async function POST(request: Request) {
    const actor = await guard(request, true)
    if (actor instanceof Response) return actor
    const parsed = createSchema.safeParse(await readJson(request))
    if (!parsed.success) return validationError(parsed.error)
    if (await nameTaken(parsed.data.name)) {
      return errorResponse(409, "NAME_TAKEN", "Вид работ с таким названием уже есть.")
    }
    const data: WorkTypeData = {
      photosBeforeRequired: false,
      photosAfterRequired: false,
      slaHours: null,
      ...parsed.data,
      isActive: true,
    }
    const row = await deps.createWorkType(data, (created) => ({
      actorId: actor.id,
      action: "workType.create",
      entity: "WorkType",
      entityId: created.id,
      after: auditFields(created),
    }))
    return NextResponse.json({ workType: serializeWorkType(row) }, { status: 201 })
  }

  async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
    const actor = await guard(request, true)
    if (actor instanceof Response) return actor
    const { id } = await context.params
    const existing = await deps.findWorkTypeById(id)
    if (!existing) return errorResponse(404, "NOT_FOUND", "Вид работ не найден.")
    const parsed = updateSchema.safeParse(await readJson(request))
    if (!parsed.success) return validationError(parsed.error)
    const data: WorkTypeData = parsed.data
    if (data.name && data.name !== existing.name && (await nameTaken(data.name, id))) {
      return errorResponse(409, "NAME_TAKEN", "Вид работ с таким названием уже есть.")
    }
    const action =
      data.isActive === false && existing.isActive
        ? "workType.deactivate"
        : data.isActive === true && !existing.isActive
          ? "workType.activate"
          : "workType.update"
    const row = await deps.updateWorkType(id, data, (updated) => ({
      actorId: actor.id,
      action,
      entity: "WorkType",
      entityId: id,
      before: auditFields(existing),
      after: auditFields(updated),
    }))
    return NextResponse.json({ workType: serializeWorkType(row) })
  }

  return { GET, POST, PATCH }
}

const production = createWorkTypeHandlers({
  requireCurrentUser,
  isEnabled: () => getCapability("employeeCabinet").enabled,
  listWorkTypes: ({ activeOnly }) =>
    prisma.workType.findMany({
      where: activeOnly ? { isActive: true } : undefined,
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    }),
  findWorkTypeById: (id) => prisma.workType.findUnique({ where: { id } }),
  findWorkTypeByName: (name) =>
    prisma.workType.findFirst({ where: { name: { equals: name, mode: "insensitive" } }, select: { id: true } }),
  createWorkType: (data, entry) =>
    prisma.$transaction(async (tx) => {
      const row = await tx.workType.create({
        data: {
          name: data.name ?? "",
          category: data.category ?? "OTHER",
          photosBeforeRequired: data.photosBeforeRequired ?? false,
          photosAfterRequired: data.photosAfterRequired ?? false,
          slaHours: data.slaHours ?? null,
          isActive: true,
        },
      })
      await writeAudit(entry(row), tx)
      return row
    }),
  updateWorkType: (id, data, entry) =>
    prisma.$transaction(async (tx) => {
      const row = await tx.workType.update({ where: { id }, data })
      await writeAudit(entry(row), tx)
      return row
    }),
})

export const { GET, POST, PATCH } = production

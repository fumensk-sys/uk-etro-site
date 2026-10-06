import { Prisma, type ServiceOffer } from "@prisma/client"
import { requireCurrentUser } from "@/lib/auth-server"
import { moduleLog } from "@/lib/inquiries/log"
import type { ServiceScopeValue } from "@/lib/inquiries/labels"
import { prisma } from "@/lib/prisma"
import { toPublicOffer, type PublicServiceOffer } from "./public"
import { SlugTakenError, createServiceOfferHandlers, type ServiceOfferRecord } from "./route"
import type { ServiceOfferData } from "./validation"

const log = moduleLog("services")

function toRecord(row: ServiceOffer): ServiceOfferRecord {
  return {
    id: row.id,
    slug: row.slug,
    category: row.category,
    scope: row.scope,
    title: row.title,
    summary: row.summary,
    description: row.description,
    territory: row.territory,
    conditions: row.conditions,
    priceKind: row.priceKind,
    priceAmount: row.priceAmount ? row.priceAmount.toString() : null,
    priceUnit: row.priceUnit,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

const order: Prisma.ServiceOfferOrderByWithRelationInput[] = [{ sortOrder: "asc" }, { title: "asc" }]

/** Включённые услуги для витрины; без scope — все территории. */
export async function listPublicOffers(scope?: ServiceScopeValue): Promise<PublicServiceOffer[]> {
  const rows = await prisma.serviceOffer.findMany({
    where: { isActive: true, ...(scope ? { scope } : {}) },
    orderBy: order,
  })
  return rows.map((row) => toPublicOffer(toRecord(row)))
}

export async function findPublicOffer(slug: string): Promise<PublicServiceOffer | null> {
  const row = await prisma.serviceOffer.findFirst({ where: { slug, isActive: true } })
  return row ? toPublicOffer(toRecord(row)) : null
}

async function saveOffer(write: () => Promise<ServiceOffer>): Promise<ServiceOfferRecord> {
  try {
    return toRecord(await write())
  } catch (error) {
    if (isUniqueViolation(error)) throw new SlugTakenError()
    throw error
  }
}

function toData(data: ServiceOfferData) {
  return { ...data, priceAmount: data.priceAmount === null ? null : new Prisma.Decimal(data.priceAmount) }
}

export const serviceOfferHandlers = createServiceOfferHandlers({
  async requireUser(request) {
    const user = await requireCurrentUser(request)
    return user ? { id: user.id, role: user.role, departmentId: null } : null
  },
  async listOffers() {
    const rows = await prisma.serviceOffer.findMany({ orderBy: [{ scope: "asc" }, ...order] })
    return rows.map(toRecord)
  },
  async findOffer(id) {
    const row = await prisma.serviceOffer.findUnique({ where: { id } })
    return row ? toRecord(row) : null
  },
  createOffer: (data) => saveOffer(() => prisma.serviceOffer.create({ data: toData(data) })),
  updateOffer: (id, data) => saveOffer(() => prisma.serviceOffer.update({ where: { id }, data: toData(data) })),
  // До lib/audit/log.ts платформы действия администратора пишутся в журнал модуля.
  async audit(entry) {
    log.info("audit", { ...entry })
  },
})

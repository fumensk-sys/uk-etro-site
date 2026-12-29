import { prisma } from "@/lib/prisma"
import { canTenantSeeReading, meterAccess, type MeterAction } from "@/lib/billing/access"
import { loadTenantContractWindows } from "@/lib/billing/meters-store-prisma"
import { toIsoDate } from "@/lib/billing/period"
import { registerResource, type AccessAction, type AccessActor, type AccessDecision } from "../policy"

// Виды объектов модуля «billing». Владелец: чат 5 (контракт платформы, раздел 4).
// "Meter" — прибор; "MeterReading" — показание и его фото (StoredFile.ownerKind, скачивание
// через /api/files/<id>). Арендатор видит приборы своих помещений, остальное — 404.

type MeterScopeRow = {
  premiseId: string | null
  isShared: boolean
  isArchived: boolean
  shares: Array<{ premiseId: string }>
}

async function evaluateMeterDecision(
  actor: AccessActor,
  meter: MeterScopeRow,
  action: AccessAction,
): Promise<AccessDecision> {
  const tenantPremiseIds =
    actor.role === "TENANT"
      ? (
          await prisma.premise.findMany({
            where: { OR: [{ tenantId: actor.id }, { contracts: { some: { tenantId: actor.id, status: "ACTIVE" } } }] },
            select: { id: true },
          })
        ).map((premise) => premise.id)
      : []
  const meterAction: MeterAction =
    action === "view" || action === "download" || action === "export" ? "view" : action === "submit" ? "submit" : "manage"
  return meterAccess(
    actor,
    { ...meter, sharePremiseIds: meter.shares.map((share) => share.premiseId) },
    meterAction,
    tenantPremiseIds,
  )
}

async function meterDecision(actor: AccessActor, meterId: string, action: AccessAction): Promise<AccessDecision> {
  const meter = await prisma.meter.findUnique({
    where: { id: meterId },
    select: { premiseId: true, isShared: true, isArchived: true, shares: { select: { premiseId: true } } },
  })
  if (!meter) return "not_found"
  return evaluateMeterDecision(actor, meter, action)
}

registerResource("Meter", meterDecision)

registerResource("MeterReading", async (actor, readingId, action) => {
  const reading = await prisma.meterReading.findUnique({
    where: { id: readingId },
    select: {
      readAt: true,
      submittedById: true,
      meter: {
        select: { premiseId: true, isShared: true, isArchived: true, shares: { select: { premiseId: true } } },
      },
    },
  })
  if (!reading) return "not_found"
  const decision = await evaluateMeterDecision(actor, reading.meter, action === "download" ? "view" : action)
  if (decision !== "allow") return decision
  if (actor.role === "TENANT") {
    const meterPremiseIds = reading.meter.isShared
      ? reading.meter.shares.map((share) => share.premiseId)
      : reading.meter.premiseId
        ? [reading.meter.premiseId]
        : []
    const contracts = await loadTenantContractWindows(prisma, actor.id)
    if (
      !canTenantSeeReading(
        actor.id,
        { readAt: toIsoDate(reading.readAt), submittedById: reading.submittedById },
        meterPremiseIds,
        contracts,
      )
    ) {
      return "not_found"
    }
  }
  return "allow"
})

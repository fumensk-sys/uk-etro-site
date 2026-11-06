import { prisma } from "@/lib/prisma"
import { meterAccess, type MeterAction } from "@/lib/billing/access"
import { registerResource, type AccessAction, type AccessActor, type AccessDecision } from "../policy"

// Виды объектов модуля «billing». Владелец: чат 5 (контракт платформы, раздел 4).
// "Meter" — прибор; "MeterReading" — показание и его фото (StoredFile.ownerKind, скачивание
// через /api/files/<id>). Арендатор видит приборы своих помещений, остальное — 404.

async function meterDecision(actor: AccessActor, meterId: string, action: AccessAction): Promise<AccessDecision> {
  const meter = await prisma.meter.findUnique({
    where: { id: meterId },
    select: { premiseId: true, isShared: true, isArchived: true, shares: { select: { premiseId: true } } },
  })
  if (!meter) return "not_found"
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

registerResource("Meter", meterDecision)

registerResource("MeterReading", async (actor, readingId, action) => {
  const reading = await prisma.meterReading.findUnique({ where: { id: readingId }, select: { meterId: true } })
  if (!reading) return "not_found"
  return meterDecision(actor, reading.meterId, action === "download" ? "view" : action)
})

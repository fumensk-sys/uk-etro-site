#!/usr/bin/env node
/**
 * Идемпотентная настройка внутреннего объекта ЛК «Корпус 6» (ул. Планетная, 30 к6)
 * и связывание с контрагентами АО «Электроагрегат» и ООО «ТД Электроагрегат».
 *
 * Инварианты:
 * - Корпус 6 (ул. Планетная, 30 к6) НИКОГДА не отображается на публичном сайте
 *   (visibility = HIDDEN + жёсткое исключение в lib/catalog.ts / filterPublicCatalog).
 * - В ЛК объект и помещения активны (isArchived = false): по ним можно создавать заявки
 *   (сотрудникам и привязанным арендаторам), привязывать пользователей, договоры,
 *   приборы учёта и переписку (поиск по «30 к6», «Корпус 6» или «Электроагрегат»).
 * - По умолчанию --dry-run (ничего не пишет). Запись только с --apply --confirm <dbName>.
 * - Если контрагенты АО «Электроагрегат» / ТД «Электроагрегат» уже загружены из 1С,
 *   скрипт переиспользует их (по нормализованному названию/ИНН) и не создаёт дубликатов.
 *
 * Использование:
 *   node scripts/setup-cabinet-building-30k6.mjs
 *   node scripts/setup-cabinet-building-30k6.mjs --apply --confirm <dbName>
 */

import path from "node:path"
import { fileURLToPath } from "node:url"
import { PrismaClient } from "@prisma/client"

export const CABINET_BUILDING_30K6 = Object.freeze({
  name: "Корпус 6",
  address: "ул. Планетная, 30 к6",
  floors: 2,
  totalArea: 1000,
})

export const CABINET_30K6_COUNTERPARTIES = Object.freeze([
  {
    key: "ao-elektroagregat",
    name: "АО «Электроагрегат»",
    fullName: "Акционерное общество «Электроагрегат»",
    premiseNumber: "6-АО",
    premiseTitle: "Корпус 6 — АО «Электроагрегат»",
    premiseFloor: 1,
    premiseArea: 500,
    contractExternalId: "cabinet-30k6-ao-elektroagregat",
    contractNumber: "ЛК-30к6-АО",
    contractTitle: "Обслуживание и заявки по объекту ул. Планетная, 30 к6 (АО «Электроагрегат»)",
    matchKind: "AO",
  },
  {
    key: "td-elektroagregat",
    name: "ООО «ТД Электроагрегат»",
    fullName: "Общество с ограниченной ответственностью «ТД Электроагрегат»",
    premiseNumber: "6-ТД",
    premiseTitle: "Корпус 6 — ТД «Электроагрегат»",
    premiseFloor: 1,
    premiseArea: 500,
    contractExternalId: "cabinet-30k6-td-elektroagregat",
    contractNumber: "ЛК-30к6-ТД",
    contractTitle: "Обслуживание и заявки по объекту ул. Планетная, 30 к6 (ТД «Электроагрегат»)",
    matchKind: "TD",
  },
])

export function normalizeOrgName(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[«»„“”"'`]/g, " ")
    .replace(/[^a-zа-я0-9]+/gu, " ")
    .trim()
}

export function isBuilding30K6(building) {
  const combined = `${building?.address ?? ""} ${building?.name ?? ""}`
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
  return (
    /планетн[а-я]*[^0-9]*30[\s,.-]*к(?:орп\.?)?\s*6(?![а-яa-z0-9])/u.test(combined) ||
    /(?:^|[\s,])корпус\s*6(?![а-яa-z0-9])/u.test(combined)
  )
}

/**
 * Сопоставляет существующего контрагента из БД (в т.ч. импортированного из 1С)
 * с АО «Электроагрегат» или ТД «Электроагрегат» без создания дублей.
 */
export function matchElektroagregatCounterparty(counterparties, matchKind) {
  const active = counterparties.filter((cp) => !cp.isArchived)
  const pool = active.length > 0 ? active : counterparties
  for (const cp of pool) {
    const norm = normalizeOrgName(`${cp.name ?? ""} ${cp.fullName ?? ""}`)
    if (!norm.includes("электроагрегат")) continue
    const isTd = /(?:^|\s)(?:тд|торговый\s+дом)(?:\s|$)/u.test(norm)
    if (matchKind === "TD" && isTd) return cp
    if (matchKind === "AO" && !isTd) return cp
  }
  return null
}

export function parseCliArgs(argv) {
  const args = { apply: false, confirm: null, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === "--apply") args.apply = true
    else if (token === "--dry-run") args.apply = false
    else if (token === "--confirm") args.confirm = argv[++i] ?? null
    else if (token === "--help" || token === "-h") args.help = true
    else throw new Error(`Неизвестный параметр: «${token}». Используйте --help.`)
  }
  return args
}

function databaseNameOf(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ""))
  } catch {
    return ""
  }
}

export async function runSetup30K6(db, { apply = false } = {}) {
  const plan = {
    mode: apply ? "apply" : "dry-run",
    building: {
      action: "reuse",
      id: /** @type {string | null} */ (null),
      name: CABINET_BUILDING_30K6.name,
      address: CABINET_BUILDING_30K6.address,
    },
    premises: /** @type {Array<{ key: string; number: string; title: string; visibility: string; action: string; id: string | null }>} */ ([]),
    counterparties: /** @type {Array<{ key: string; name: string; action: string; id: string | null }>} */ ([]),
    links: /** @type {Array<{ key: string; contractNumber: string; counterpartyName: string; premiseNumber: string; action: string }>} */ ([]),
  }

  const allBuildings = await db.building.findMany({
    select: { id: true, name: true, address: true },
    orderBy: { id: "asc" },
  })
  let building = allBuildings.find(isBuilding30K6) ?? null

  if (!building) {
    plan.building.action = "create"
    if (apply) {
      building = await db.building.create({
        data: {
          name: CABINET_BUILDING_30K6.name,
          address: CABINET_BUILDING_30K6.address,
          floors: CABINET_BUILDING_30K6.floors,
          totalArea: CABINET_BUILDING_30K6.totalArea,
        },
        select: { id: true, name: true, address: true },
      })
      plan.building.id = building.id
    }
  } else {
    plan.building.id = building.id
    plan.building.name = building.name
    plan.building.address = building.address
  }

  const allCounterparties = await db.counterparty.findMany({
    select: { id: true, name: true, fullName: true, inn: true, isArchived: true, portalUserId: true },
    orderBy: { id: "asc" },
  })

  for (const spec of CABINET_30K6_COUNTERPARTIES) {
    // 1. Контрагент (переиспользуем из 1С, если уже загружен)
    let cp = matchElektroagregatCounterparty(allCounterparties, spec.matchKind)
    if (!cp) {
      plan.counterparties.push({ key: spec.key, name: spec.name, action: "create", id: null })
      if (apply) {
        cp = await db.counterparty.create({
          data: {
            name: spec.name,
            fullName: spec.fullName,
            kind: "LEGAL_ENTITY",
            externalSystem: "PORTAL",
            externalId: `cabinet-cp-${spec.key}`,
            comment: "Служебная привязка к объекту ул. Планетная, 30 к6 (скрыт с публичного сайта)",
          },
          select: { id: true, name: true, fullName: true, inn: true, isArchived: true, portalUserId: true },
        })
        allCounterparties.push(cp)
        plan.counterparties[plan.counterparties.length - 1].id = cp.id
      }
    } else {
      plan.counterparties.push({ key: spec.key, name: cp.name, action: "reuse", id: cp.id })
    }

    // 2. Внутреннее помещение корпуса 6 (strictly visibility = HIDDEN, isArchived = false)
    let premise = building
      ? await db.premise.findUnique({
          where: { buildingId_number: { buildingId: building.id, number: spec.premiseNumber } },
          select: { id: true, number: true, visibility: true, isArchived: true, tenantId: true },
        })
      : null

    if (!premise) {
      plan.premises.push({
        key: spec.key,
        number: spec.premiseNumber,
        title: spec.premiseTitle,
        visibility: "HIDDEN",
        action: "create",
        id: null,
      })
      if (apply && building) {
        premise = await db.premise.create({
          data: {
            buildingId: building.id,
            number: spec.premiseNumber,
            title: spec.premiseTitle,
            floor: spec.premiseFloor,
            area: spec.premiseArea,
            status: "OCCUPIED",
            monthlyRent: 0,
            visibility: "HIDDEN",
            isArchived: false,
            tenantId: cp?.portalUserId ?? null,
            description: "Служебный объект ЛК (не отображается на публичном сайте).",
          },
          select: { id: true, number: true, visibility: true, isArchived: true, tenantId: true },
        })
        plan.premises[plan.premises.length - 1].id = premise.id
      }
    } else {
      const needsFix =
        premise.visibility !== "HIDDEN" ||
        premise.isArchived ||
        Boolean(cp?.portalUserId && !premise.tenantId)
      plan.premises.push({
        key: spec.key,
        number: premise.number,
        title: spec.premiseTitle,
        visibility: "HIDDEN",
        action: needsFix ? "update" : "reuse",
        id: premise.id,
      })
      if (apply && needsFix) {
        premise = await db.premise.update({
          where: { id: premise.id },
          data: {
            visibility: "HIDDEN",
            isArchived: false,
            ...(cp?.portalUserId && !premise.tenantId ? { tenantId: cp.portalUserId } : {}),
          },
          select: { id: true, number: true, visibility: true, isArchived: true, tenantId: true },
        })
      }
    }

    // 3. Связь контрагент ↔ помещение 30 к6 через LeaseContract + LeaseContractPremise
    const existingContract = await db.leaseContract.findUnique({
      where: { externalSystem_externalId: { externalSystem: "PORTAL", externalId: spec.contractExternalId } },
      select: { id: true, counterpartyId: true, status: true, isArchived: true },
    })

    if (!existingContract) {
      plan.links.push({
        key: spec.key,
        contractNumber: spec.contractNumber,
        counterpartyName: cp?.name ?? spec.name,
        premiseNumber: spec.premiseNumber,
        action: "create",
      })
      if (apply && cp && premise) {
        const createdContract = await db.leaseContract.create({
          data: {
            number: spec.contractNumber,
            date: new Date("2026-01-01T00:00:00Z"),
            counterpartyId: cp.id,
            kind: "Обслуживание",
            title: spec.contractTitle,
            status: "ACTIVE",
            isArchived: false,
            externalSystem: "PORTAL",
            externalId: spec.contractExternalId,
          },
          select: { id: true },
        })
        await db.leaseContractPremise.upsert({
          where: { leaseContractId_premiseId: { leaseContractId: createdContract.id, premiseId: premise.id } },
          create: { leaseContractId: createdContract.id, premiseId: premise.id, area: spec.premiseArea },
          update: {},
        })
      }
    } else {
      const linkExists = premise
        ? await db.leaseContractPremise.findUnique({
            where: { leaseContractId_premiseId: { leaseContractId: existingContract.id, premiseId: premise.id } },
            select: { id: true },
          })
        : null
      const needsUpdate = !linkExists || existingContract.isArchived || existingContract.status !== "ACTIVE"
      plan.links.push({
        key: spec.key,
        contractNumber: spec.contractNumber,
        counterpartyName: cp?.name ?? spec.name,
        premiseNumber: spec.premiseNumber,
        action: needsUpdate ? "update" : "reuse",
      })
      if (apply && premise && needsUpdate) {
        await db.leaseContract.update({
          where: { id: existingContract.id },
          data: { status: "ACTIVE", isArchived: false },
        })
        if (!linkExists) {
          await db.leaseContractPremise.create({
            data: { leaseContractId: existingContract.id, premiseId: premise.id, area: spec.premiseArea },
          })
        }
      }
    }
  }

  return plan
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2))
  if (args.help) {
    console.log(
      [
        "Идемпотентная привязка внутреннего объекта ЛК «Корпус 6» (ул. Планетная, 30 к6)",
        "к контрагентам АО «Электроагрегат» и ООО «ТД Электроагрегат» (скрыт с сайта).",
        "",
        "Запуск:",
        "  node scripts/setup-cabinet-building-30k6.mjs [--dry-run]",
        "  node scripts/setup-cabinet-building-30k6.mjs --apply --confirm <имя_базы>",
      ].join("\n"),
    )
    return
  }

  const dbUrl = process.env.DATABASE_URL?.trim() ?? ""
  if (!dbUrl) {
    throw new Error("Не задан DATABASE_URL.")
  }
  if (args.apply) {
    const dbName = databaseNameOf(dbUrl)
    if (!dbName || dbName !== args.confirm) {
      throw new Error(
        `Имя БД («${dbName || "не задано"}») не совпадает с --confirm «${args.confirm ?? ""}». Запись отменена.`,
      )
    }
  }

  const db = new PrismaClient()
  try {
    const report = await runSetup30K6(db, { apply: args.apply })
    console.log(JSON.stringify(report, null, 2))
  } finally {
    await db.$disconnect()
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
}

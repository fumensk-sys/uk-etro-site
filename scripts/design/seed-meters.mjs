#!/usr/bin/env node
// Design Harness, экран 5 (приборы учёта и начисления): демо-данные для скриншотов. Идемпотентно, ничего не удаляет.
// Только временная база с суффиксом _test/_ci/_dev/_e2e. В данных нет символов вне кириллицы/латиницы (БД в WIN1251):
// единицы воды - "куб. м", без "²", "³", "₽", эмодзи.
//
//   $env:DATABASE_URL='postgresql://uketro:uketro_local_tmp@127.0.0.1:55432/uk_etro_design_test?schema=public'
//   node scripts/design/seed-meters.mjs
//
// Шаг 1 (Prisma): тарифы со сменой 01.10, 6 приборов, показания за 3 периода с границей 01.10, замена прибора, исправление.
// Шаг 2 (HTTP, если отвечает DESIGN_BASE_URL, по умолчанию http://127.0.0.1:3010): показания с фото через API, возврат с причиной,
// расчёты 2026-09 (подтверждён) и 2026-10 (на проверке). Без стенда шаг пропускается с предупреждением.
import { deflateSync } from "node:zlib"
import { PrismaClient } from "@prisma/client"

const database = (() => {
  try {
    return decodeURIComponent(new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, ""))
  } catch {
    return ""
  }
})()
if (process.env.NODE_ENV === "production" || !/_(test|ci|dev|e2e)$/.test(database)) {
  console.error(`Отказ: сид приборов разрешён только для тестовой базы, получено <${database}>.`)
  process.exit(1)
}

const prisma = new PrismaClient()
const BASE_URL = (process.env.DESIGN_BASE_URL || "http://127.0.0.1:3010").replace(/\/$/, "")
const PASSWORD = process.env.DESIGN_PASSWORD || "Design-Local-Pass-12"

const day = (value) => new Date(`${value}T00:00:00.000Z`)
const at = (value, hour = 9) => new Date(`${value}T${String(hour).padStart(2, "0")}:15:00.000Z`)

/** Цена с НДС за единицу до копеек, как lib/billing/tariffs.ts (округление half-up), без плавающей точки. */
function grossPrice(price, vat) {
  const [whole, fraction = ""] = price.split(".")
  const scaled = BigInt(whole + fraction.padEnd(4, "0"))
  const cents = (scaled * BigInt(100 + vat) + 5000n) / 10000n
  const text = cents.toString().padStart(3, "0")
  return `${text.slice(0, -2)}.${text.slice(-2)}`
}

// ---------- Тарифы: до 30.09 и с 01.10 (смена внутри расчётного периода воды и тепла) ----------
const TARIFFS = [
  ["ELECTRICITY", "", "кВт·ч", "Электроэнергия", [["2026-01-01", "2026-09-30", "5.9800"], ["2026-10-01", null, "6.4100"]]],
  ["COLD_WATER", "water", "куб. м", "Холодная вода, питьевая", [["2026-01-01", "2026-09-30", "40.2500"], ["2026-10-01", null, "43.8700"]]],
  ["COLD_WATER", "wastewater", "куб. м", "Водоотведение", [["2026-01-01", "2026-09-30", "31.7500"], ["2026-10-01", null, "34.2000"]]],
  ["HEATING", "", "Гкал", "Тепловая энергия", [["2026-01-01", "2026-09-30", "2345.6700"], ["2026-10-01", null, "2481.0300"]]],
  [
    "MAKEUP_WATER",
    "",
    "куб. м",
    "Хим. очищенная вода (подпитка теплосети)",
    [["2026-01-01", "2026-09-30", "118.4000"], ["2026-10-01", null, "124.7500"]],
  ],
]

// ---------- Приборы ----------
// readings: [kind, period, readAt, value, status, sourceKey, extra]
const REG = "REGULAR"
const METERS = [
  {
    key: "e101",
    serialNumber: "МЭ-451872",
    resource: "ELECTRICITY",
    unit: "кВт·ч",
    premise: "101",
    coefficient: "30",
    periodStartDay: 1,
    installedAt: "2025-03-12",
    initialValue: "10450",
    responsible: "electric@demo.uketro.test",
    note: "Трансформаторное включение, коэффициент 30. Счётчик в электрощитовой, 1 этаж.",
    readings: [
      [REG, "2026-08", "2026-09-01", "12290", "CONFIRMED", "tenant1"],
      [REG, "2026-09", "2026-10-01", "12406", "CONFIRMED", "tenant1"],
    ],
  },
  {
    key: "e202",
    serialNumber: "МЭ-203344",
    resource: "ELECTRICITY",
    unit: "кВт·ч",
    premise: "202",
    coefficient: "1",
    periodStartDay: 1,
    installedAt: "2025-03-12",
    initialValue: "3900",
    responsible: "electric@demo.uketro.test",
    note: "",
    readings: [
      [REG, "2026-08", "2026-09-01", "4180.5", "CONFIRMED", "electric"],
      [REG, "2026-09", "2026-10-01", "4310.5", "CONFIRMED", "electric"],
    ],
  },
  {
    key: "w101",
    serialNumber: "ХВС-77310",
    resource: "COLD_WATER",
    unit: "куб. м",
    premise: "101",
    coefficient: "1",
    periodStartDay: 22,
    installedAt: "2024-11-20",
    initialValue: "0",
    responsible: "electric@demo.uketro.test",
    note: "Расчётный период с 22 числа.",
    readings: [
      [REG, "2026-08", "2026-08-21", "598", "CONFIRMED", "electric"],
      [REG, "2026-09", "2026-09-21", "612.4", "CONFIRMED", "electric"],
      ["BOUNDARY", "2026-10", "2026-10-01", "616", "CONFIRMED", "electric"],
      [REG, "2026-10", "2026-10-21", "627.1", "CONFIRMED", "electric"],
    ],
  },
  {
    key: "w202",
    serialNumber: "ХВС-77418",
    resource: "COLD_WATER",
    unit: "куб. м",
    premise: "202",
    coefficient: "1",
    periodStartDay: 22,
    installedAt: "2024-11-20",
    initialValue: "0",
    responsible: "electric@demo.uketro.test",
    note: "На 01.10 показание не внесено: демонстрация пропуска данных.",
    readings: [
      [REG, "2026-08", "2026-08-21", "310.2", "CONFIRMED", "electric"],
      [REG, "2026-09", "2026-09-21", "321", "CONFIRMED", "electric"],
      [REG, "2026-10", "2026-10-21", "333.5", "CONFIRMED", "electric"],
    ],
  },
  {
    key: "h1",
    serialNumber: "ТС-9021",
    resource: "HEATING",
    unit: "Гкал",
    premise: null,
    isShared: true,
    groupName: "Отопление 1 этажа (помещения 101 и 202)",
    shares: [["101", "60"], ["202", "40"]],
    coefficient: "1",
    periodStartDay: 26,
    installedAt: "2023-10-05",
    initialValue: "0",
    responsible: "electric@demo.uketro.test",
    note: "Расчётный период с 26 числа.",
    readings: [
      [REG, "2026-08", "2026-08-25", "205.318", "CONFIRMED", "electric"],
      [REG, "2026-09", "2026-09-25", "207.904", "CONFIRMED", "electric"],
      ["BOUNDARY", "2026-10", "2026-10-01", "209.004", "CONFIRMED", "electric"],
      [REG, "2026-10", "2026-10-25", "214.382", "CONFIRMED", "electric"],
    ],
  },
  {
    key: "mk",
    serialNumber: "ПВ-0007",
    resource: "MAKEUP_WATER",
    unit: "куб. м",
    premise: null,
    coefficient: "1",
    periodStartDay: 1,
    installedAt: "2025-03-01",
    initialValue: "0",
    responsible: null,
    note: "Прибор здания: подпитка теплосети, арендаторам не начисляется.",
    event: {
      kind: "REPLACEMENT",
      occurredAt: "2026-08-14",
      finalValue: "912.5",
      initialValue: "0",
      previousSerial: "ПВ-0003",
      newSerial: "ПВ-0007",
      reason: "Замена по акту: истёк межповерочный интервал.",
    },
    readings: [
      [REG, "2026-07", "2026-08-01", "905", "CONFIRMED", "electric"],
      [REG, "2026-08", "2026-09-01", "41.3", "CONFIRMED", "electric"],
      [REG, "2026-09", "2026-10-01", "84.6", "CONFIRMED", "electric"],
      [REG, "2026-10", "2026-11-01", "128.2", "CONFIRMED", "electric"],
    ],
  },
]

// ---------- Фото показаний (PNG без зависимостей): табло счётчика с цифрами ----------
const SEGMENTS = {
  0: "abcdef",
  1: "bc",
  2: "abdeg",
  3: "abcdg",
  4: "bcfg",
  5: "acdfg",
  6: "acdefg",
  7: "abc",
  8: "abcdefg",
  9: "abcdfg",
}

function crc32(buffer) {
  let crc = ~0
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return ~crc >>> 0
}

function chunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, "ascii")
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, tail])
}

function meterPhoto(text) {
  const width = 480
  const height = 300
  const pixels = Buffer.alloc(width * height * 3)
  const rect = (x, y, w, h, color) => {
    for (let row = y; row < y + h; row += 1) {
      for (let col = x; col < x + w; col += 1) {
        const offset = (row * width + col) * 3
        pixels[offset] = color[0]
        pixels[offset + 1] = color[1]
        pixels[offset + 2] = color[2]
      }
    }
  }
  rect(0, 0, width, height, [58, 62, 56])
  rect(24, 24, width - 48, height - 48, [214, 210, 196])
  rect(48, 60, width - 96, 110, [60, 70, 58])
  rect(54, 66, width - 108, 98, [176, 190, 160])
  rect(48, 200, 120, 14, [120, 116, 104])
  rect(190, 200, 90, 14, [120, 116, 104])
  rect(300, 200, 132, 14, [120, 116, 104])
  const ink = [30, 40, 28]
  const cell = 52
  const thick = 7
  let x = 62
  for (const symbol of text) {
    if (symbol === ".") {
      rect(x + 4, 72 + 76, 9, 9, ink)
      x += 20
      continue
    }
    const on = SEGMENTS[symbol] ?? ""
    const top = 74
    const bar = (cond, bx, by, bw, bh) => cond && rect(bx, by, bw, bh, ink)
    bar(on.includes("a"), x + thick, top, cell - thick * 2, thick)
    bar(on.includes("b"), x + cell - thick, top + thick, thick, 36)
    bar(on.includes("c"), x + cell - thick, top + 36 + thick * 2, thick, 36)
    bar(on.includes("d"), x + thick, top + 72 + thick * 2, cell - thick * 2, thick)
    bar(on.includes("e"), x, top + 36 + thick * 2, thick, 36)
    bar(on.includes("f"), x, top + thick, thick, 36)
    bar(on.includes("g"), x + thick, top + 36 + thick, cell - thick * 2, thick)
    x += cell + 12
  }
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let row = 0; row < height; row += 1) {
    raw[row * (width * 3 + 1)] = 0
    pixels.copy(raw, row * (width * 3 + 1) + 1, row * width * 3, (row + 1) * width * 3)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

// ---------- Шаг 1: Prisma ----------
async function seedData() {
  const users = {}
  for (const [key, email] of [
    ["admin", "admin@demo.uketro.test"],
    ["electric", "electric@demo.uketro.test"],
    ["tenant1", "tenant1@demo.uketro.test"],
  ]) {
    users[key] = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } })
  }
  const premises = await prisma.premise.findMany({ select: { id: true, number: true, buildingId: true } })
  const premise = (number) => {
    const found = premises.find((item) => item.number === number)
    if (!found) throw new Error(`Нет помещения ${number}: сначала npm run design:seed`)
    return found
  }
  const building = premise("101").buildingId

  let tariffs = 0
  for (const [resource, component, unit, name, versions] of TARIFFS) {
    for (const [validFrom, validTo, price] of versions) {
      const exists = await prisma.tariff.findFirst({ where: { resource, component, validFrom: day(validFrom), buildingId: null }, select: { id: true } })
      if (exists) continue
      await prisma.tariff.create({
        data: {
          name: validTo ? `${name}, до ${validTo.split("-").reverse().join(".")}` : `${name}, с ${validFrom.split("-").reverse().join(".")}`,
          resource,
          unit,
          price,
          component,
          vatRate: "22",
          priceWithVat: grossPrice(price, 22),
          validFrom: day(validFrom),
          validTo: validTo ? day(validTo) : null,
          buildingId: null,
          note: "Демонстрационный тариф (уведомление о ценах 2026, НДС 22%).",
          createdById: users.admin.id,
        },
      })
      tariffs += 1
    }
  }

  let created = 0
  for (const spec of METERS) {
    let meter = await prisma.meter.findUnique({ where: { resource_serialNumber: { resource: spec.resource, serialNumber: spec.serialNumber } } })
    if (!meter) {
      const responsible = spec.responsible ? await prisma.user.findUniqueOrThrow({ where: { email: spec.responsible }, select: { id: true } }) : null
      meter = await prisma.meter.create({
        data: {
          serialNumber: spec.serialNumber,
          resource: spec.resource,
          unit: spec.unit,
          buildingId: building,
          premiseId: spec.premise ? premise(spec.premise).id : null,
          isShared: Boolean(spec.isShared),
          groupName: spec.groupName ?? "",
          responsibleId: responsible?.id ?? null,
          installedAt: day(spec.installedAt),
          initialValue: spec.initialValue,
          coefficient: spec.coefficient,
          periodStartDay: spec.periodStartDay,
          note: spec.note,
        },
      })
      created += 1
    }
    if (spec.shares) {
      for (const [number, percent] of spec.shares) {
        await prisma.meterShare.upsert({
          where: { meterId_premiseId: { meterId: meter.id, premiseId: premise(number).id } },
          update: {},
          create: { meterId: meter.id, premiseId: premise(number).id, percent },
        })
      }
    }
    if (spec.event) {
      const exists = await prisma.meterEvent.findFirst({ where: { meterId: meter.id, occurredAt: day(spec.event.occurredAt) }, select: { id: true } })
      if (!exists) {
        await prisma.meterEvent.create({
          data: { ...spec.event, occurredAt: day(spec.event.occurredAt), meterId: meter.id, createdById: users.admin.id, createdAt: at(spec.event.occurredAt, 8) },
        })
      }
    }
    for (const [kind, period, readAt, value, status, source] of spec.readings) {
      const activeKey = kind === REG ? `${meter.id}:${period}` : `${meter.id}:B:${readAt}`
      if (await prisma.meterReading.findUnique({ where: { activeKey }, select: { id: true } })) continue
      const sourceKind = source === "tenant1" ? "TENANT" : "STAFF"
      await prisma.meterReading.create({
        data: {
          meterId: meter.id,
          kind,
          period,
          readAt: day(readAt),
          value,
          source: sourceKind,
          status,
          activeKey,
          submittedById: users[source].id,
          submittedAt: at(readAt, 7),
          reviewedById: users.admin.id,
          reviewedAt: at(readAt, 12),
        },
      })
    }
  }

  // Исправление показания: прежняя версия остаётся в истории (v1 неактивна, v2 действует).
  const e101 = await prisma.meter.findUniqueOrThrow({ where: { resource_serialNumber: { resource: "ELECTRICITY", serialNumber: "МЭ-451872" } } })
  const activeKey = `${e101.id}:2026-10`
  if (!(await prisma.meterReading.findUnique({ where: { activeKey }, select: { id: true } }))) {
    const first = await prisma.meterReading.create({
      data: {
        meterId: e101.id,
        kind: REG,
        period: "2026-10",
        readAt: day("2026-11-01"),
        value: "12542",
        source: "TENANT",
        status: "SUBMITTED",
        version: 1,
        submittedById: users.tenant1.id,
        submittedAt: at("2026-11-01", 6),
        note: "Передано из кабинета.",
      },
    })
    await prisma.meterReading.create({
      data: {
        meterId: e101.id,
        kind: REG,
        period: "2026-10",
        readAt: day("2026-11-01"),
        value: "12524",
        source: "STAFF",
        status: "CONFIRMED",
        version: 2,
        previousId: first.id,
        activeKey,
        correctionReason: "Опечатка при вводе: переставлены цифры, исправлено по фото табло.",
        submittedById: users.electric.id,
        submittedAt: at("2026-11-02", 8),
        reviewedById: users.admin.id,
        reviewedAt: at("2026-11-02", 11),
      },
    })
  }
  console.log(`Prisma: тарифов добавлено ${tariffs}, приборов создано ${created}.`)
  return { building, premises }
}

// ---------- Шаг 2: HTTP ----------
async function seedViaApi(buildingId) {
  let playwright
  try {
    playwright = await import("@playwright/test")
  } catch {
    console.warn("HTTP-шаг пропущен: нет @playwright/test.")
    return
  }
  const login = async (email) => {
    const context = await playwright.request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { Origin: BASE_URL } })
    const response = await context.post("/api/auth/login", { data: { email, password: PASSWORD } }).catch(() => null)
    if (!response?.ok()) {
      await context.dispose()
      return null
    }
    return context
  }
  const admin = await login("admin@demo.uketro.test")
  if (!admin) {
    console.warn(`HTTP-шаг пропущен: стенд ${BASE_URL} не отвечает или вход не удался.`)
    return
  }
  const tenant = await login("tenant1@demo.uketro.test")
  const employee = await login("electric@demo.uketro.test")
  const find = (serialNumber) => prisma.meter.findFirst({ where: { serialNumber }, select: { id: true } })
  const exists = (meterId, period) => prisma.meterReading.findFirst({ where: { meterId, period, kind: REG }, select: { id: true } })

  async function submit(context, serialNumber, period, readAt, value, note) {
    const meter = await find(serialNumber)
    if (!meter || (await exists(meter.id, period))) return null
    const upload = await context.post("/api/meters/photos", {
      multipart: {
        file: { name: "meter.png", mimeType: "image/png", buffer: meterPhoto(value.padStart(6, "0")) },
        idempotencyKey: `design-meters-${serialNumber}-${period}`,
      },
    })
    const photo = upload.ok() ? (await upload.json()).file.id : null
    if (!photo) console.warn(`Фото для ${serialNumber} ${period} не загружено: HTTP ${upload.status()}`)
    const response = await context.post(`/api/meters/${meter.id}/readings`, {
      data: { kind: REG, period, readAt, value, note, ...(photo ? { photoFileId: photo } : {}) },
    })
    if (!response.ok()) {
      console.warn(`Показание ${serialNumber} ${period}: HTTP ${response.status()} ${await response.text()}`)
      return null
    }
    return { meterId: meter.id, reading: (await response.json()).reading }
  }

  if (tenant) {
    await submit(tenant, "МЭ-451872", "2026-11", "2026-11-19", "12636", "Снято 19 ноября, вечером.")
    const water = await submit(tenant, "ХВС-77310", "2026-11", "2026-11-20", "639", "")
    if (water) {
      const response = await admin.patch(`/api/meters/${water.meterId}/readings/${water.reading.id}`, {
        data: { action: "RETURN", reason: "Фото нечитаемо: цифры на табло не видны. Переснимите при хорошем освещении и передайте снова." },
      })
      if (!response.ok()) console.warn(`Возврат показания: HTTP ${response.status()}`)
    }
  }
  if (employee) {
    const sent = await submit(employee, "МЭ-203344", "2026-10", "2026-11-01", "4338", "Показание снято по табло в электрощитовой.")
    if (sent) {
      const response = await admin.patch(`/api/meters/${sent.meterId}/readings/${sent.reading.id}`, {
        data: { action: "RETURN", reason: "Значение не совпадает с фото: на табло 4358.0. Исправьте показание." },
      })
      if (!response.ok()) console.warn(`Возврат показания: HTTP ${response.status()}`)
    }
  }

  for (const period of ["2026-09", "2026-10"]) {
    if (await prisma.chargeRun.findFirst({ where: { period, buildingId }, select: { id: true } })) continue
    const response = await admin.post("/api/charges", { data: { period, buildingId } })
    if (!response.ok()) {
      console.warn(`Расчёт ${period}: HTTP ${response.status()} ${await response.text()}`)
      continue
    }
    const run = (await response.json()).run
    console.log(`Расчёт ${period}: версия ${run.version}, итого ${run.totalAmount}, без начисления ${run.issuesCount}.`)
    if (period === "2026-09" && run.issuesCount === 0) {
      const confirmed = await admin.patch(`/api/charges/${run.id}`, { data: { action: "CONFIRM" } })
      if (!confirmed.ok()) console.warn(`Подтверждение расчёта ${period}: HTTP ${confirmed.status()}`)
    }
  }
  await Promise.all([admin, tenant, employee].map((context) => context?.dispose()))
}

try {
  const { building } = await seedData()
  await seedViaApi(building)
  console.log("Готово: /admin/meters, /admin/charges, /admin/tariffs, /dashboard/meters.")
} finally {
  await prisma.$disconnect()
}

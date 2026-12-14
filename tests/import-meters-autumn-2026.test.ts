import assert from "node:assert/strict"
import test from "node:test"
import { Prisma } from "@prisma/client"
import * as XLSX from "xlsx"
import {
  buildSummary,
  computeElectricityDelta,
  createAnonymizer,
  extractBuildingHint,
  formatReconciliationReport,
  normalizeTenantKey,
  parseCliArgs,
  parseDecimalCell,
  parseElectricityWorkbook,
  parseRegistryWorkbook,
  reconcileRecords,
} from "../scripts/import-meters-autumn-2026.mjs"

const { Decimal } = Prisma

test("parseDecimalCell различает пропуск (null) и явный ноль (0) и работает без float-погрешности", () => {
  for (const empty of [null, undefined, "", "   ", "-", "—", "н/д", "N/A"]) {
    const res = parseDecimalCell(empty)
    assert.equal(res.status, "MISSING", `значение «${String(empty)}» должно быть пропуском`)
    assert.equal(res.value, null)
  }

  const zeroNum = parseDecimalCell(0)
  assert.equal(zeroNum.status, "OK")
  assert.equal(zeroNum.value?.toFixed(), "0")

  const zeroStr = parseDecimalCell("0,00")
  assert.equal(zeroStr.status, "OK")
  assert.equal(zeroStr.value?.toFixed(), "0")

  const exact = parseDecimalCell("12 345,6789")
  assert.equal(exact.status, "OK")
  assert.equal(exact.value?.toFixed(), "12345.6789")

  assert.equal(parseDecimalCell("-5").status, "INVALID")
  assert.equal(parseDecimalCell("1.12345").status, "INVALID", "больше 4 знаков после запятой запрещено")
  assert.equal(parseDecimalCell("abc").status, "INVALID")
})

test("computeElectricityDelta: точный Decimal, пропуски не подменяются 0, переброс разрядности через ноль", () => {
  // Отсутствующее конечное показание → строго пропуск, никогда не 0
  const missing = computeElectricityDelta({
    startReading: new Decimal("1000"),
    endReading: null,
    coefficient: new Decimal("40"),
  })
  assert.equal(missing.status, "MISSING_READING")
  assert.equal(missing.diff, null)
  assert.equal(missing.consumption, null)

  // Точная дробная арифметика без float (0.3 - 0.1 = 0.2, × 900 = 180)
  const fractional = computeElectricityDelta({
    startReading: new Decimal("10.1"),
    endReading: new Decimal("10.3"),
    coefficient: new Decimal("900"),
    excelConsumption: new Decimal("180"),
  })
  assert.equal(fractional.status, "OK")
  assert.equal(fractional.diff?.toFixed(), "0.2")
  assert.equal(fractional.consumption?.toFixed(), "180")
  assert.equal(fractional.consumptionMismatch, false)

  // Фактический нулевой расход (end == start)
  const zero = computeElectricityDelta({
    startReading: new Decimal("7080"),
    endReading: new Decimal("7080"),
    coefficient: new Decimal("900"),
    excelConsumption: new Decimal("0"),
  })
  assert.equal(zero.status, "ZERO_CONSUMPTION")
  assert.equal(zero.consumption?.toFixed(), "0")

  // 5-значный переброс через ноль (как строка 66 ООО «Новотрейд-Сибирь»)
  const rollover5 = computeElectricityDelta({
    startReading: new Decimal("96067"),
    endReading: new Decimal("1827"),
    coefficient: new Decimal("1"),
    diffFormula: "D66-C66+100000",
    excelConsumption: new Decimal("5760"),
  })
  assert.equal(rollover5.status, "ROLLOVER_RESET")
  assert.equal(rollover5.diff?.toFixed(), "5760")
  assert.equal(rollover5.consumption?.toFixed(), "5760")
  assert.deepEqual(rollover5.rollover, { kind: "RESET", finalValue: "100000", initialValue: "0" })
  assert.equal(rollover5.consumptionMismatch, false)

  // 6-значный переброс через ноль (как строка 135 ТП-16)
  const rollover6 = computeElectricityDelta({
    startReading: new Decimal("999878"),
    endReading: new Decimal("11320"),
    coefficient: new Decimal("1"),
    diffFormula: "D135-C135+1000000",
    excelConsumption: new Decimal("11442"),
  })
  assert.equal(rollover6.status, "ROLLOVER_RESET")
  assert.equal(rollover6.diff?.toFixed(), "11442")
  assert.deepEqual(rollover6.rollover, { kind: "RESET", finalValue: "1000000", initialValue: "0" })

  // Отрицательная дельта без формулы переброса не подгоняется автоматически
  const negative = computeElectricityDelta({
    startReading: new Decimal("5000"),
    endReading: new Decimal("4900"),
    coefficient: new Decimal("1"),
    diffFormula: "D5-C5",
  })
  assert.equal(negative.status, "NEGATIVE_DELTA")
  assert.equal(negative.consumption, null)
})

test("parseRegistryWorkbook разбирает коммерческий и некоммерческий учёт, периоды 26/22, доли и пропуски номера", () => {
  const wb = XLSX.utils.book_new()
  const rows = [
    ["п/п", "вид учета", null, "Прибор учета", null, null, "заводской №", null, "место установки", null, null, "примечания"],
    ["Коммерческий учет"],
    [1, "тепло", null, "СПТ943", null, null, 33143, null, "ЦТП корпус 9", null, null, "период 26-25 числа мес."],
    [2, "вода", null, "СПТ941.1", null, null, 69682, null, "Корпус 2Г, 2 этаж", null, null, "период 22-21 числа мес."],
    ["Не коммерческий учет"],
    [6, "тепло", null, "СПТ941.2", null, null, 94976, null, "Корпус 1Б", null, null, '42% "Эл.маг.системы"'],
    [26, "вода", null, "СГВ-15", null, null, 20284346, null, 'Корпус 5 "Авангард пласт" 1', null, null, null],
    [49, "вода", null, null, null, null, null, null, "Корпус 2Б подвал", null, null, null],
    [null, "вода", null, "СВУ-15", null, null, "9104439 17", null, 'Корпус 2В "кофейня"', null, null, null],
  ]
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Лист1")

  const parsed = parseRegistryWorkbook(wb, "Счетчики осень 2026.xlsx")
  assert.equal(parsed.records.length, 6)

  assert.equal(parsed.records[0].section, "COMMERCIAL")
  assert.equal(parsed.records[0].resource, "HEATING")
  assert.equal(parsed.records[0].unit, "Гкал")
  assert.equal(parsed.records[0].periodStartDay, 26)

  assert.equal(parsed.records[1].resource, "COLD_WATER")
  assert.equal(parsed.records[1].unit, "м³")
  assert.equal(parsed.records[1].periodStartDay, 22)

  assert.equal(parsed.records[2].shareHintPercent, "42")
  assert.equal(parsed.records[2].tenantKey, "электромагнитные системы")
  assert.ok(parsed.records[2].issues.includes("SHARED_METER_PERCENT_HINT"))

  assert.equal(parsed.records[3].buildingHint.corpusCode, "5")
  assert.equal(parsed.records[3].tenantKey, "авангардпласт")

  assert.equal(parsed.records[4].serialNumber, null)
  assert.ok(parsed.records[4].issues.includes("MISSING_SERIAL"))

  assert.equal(parsed.records[5].serialNumber, "9104439 17")
  assert.equal(parsed.records[5].buildingHint.corpusCode, "2в")
})

test("parseElectricityWorkbook распознаёт период, вкладку-несовпадение, пропуски, коэффициенты 900/1200 и ТП-блок", () => {
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([
    ["Фактический расход электроэнергии по арендаторам за Октябрь - месяц 2026 - год"],
    ["Организация"],
    [],
    ["Наименование арендатора", "Номер счетчика", "Начальные показания", "Конечные показания", "Разность", "Коэфф. трансф", "Расход кВт / час"],
    ['ООО "Гринлайн -Регион 22"', 39088955, 7080, 7080, 0, 900, 0],
    ['ООО "Авангардпласт"', 42169471, 5510, 5638, 128, 30, 3840],
    ['ООО "БезПоказания"', 999001, 1200, null, null, 1, null],
    ["Итого:", null, null, null, null, null, 3840],
    ["ЦРП -3 ТП -19", 49049843, 733, 761, 28, 1200, 33600],
    ["ИТОГО:", null, null, null, null, null, 33600],
    [null, null, null, null, null, "К-6", 177523],
  ])
  XLSX.utils.book_append_sheet(wb, ws, "Сентябрь")

  const parsed = parseElectricityWorkbook(wb, { sourceFile: "elec.xlsx" })
  assert.equal(parsed.period, "2026-10")
  assert.equal(parsed.previousPeriod, "2026-09")
  assert.equal(parsed.warnings.length, 1, "должно быть предупреждение о несовпадении имени вкладки Сентябрь и заголовка 2026-10")
  assert.equal(parsed.records.length, 4)

  const [zeroRow, okRow, missingRow, techRow] = parsed.records
  assert.equal(zeroRow.readingStatus, "ZERO_CONSUMPTION")
  assert.equal(zeroRow.coefficient?.toFixed(), "900")
  assert.equal(zeroRow.consumption?.toFixed(), "0")

  assert.equal(okRow.readingStatus, "OK")
  assert.equal(okRow.consumption?.toFixed(), "3840")

  assert.equal(missingRow.readingStatus, "MISSING_READING")
  assert.equal(missingRow.endReading, null, "отсутствующее показание строго null, не 0")
  assert.equal(missingRow.consumption, null)
  assert.ok(missingRow.issues.includes("MISSING_READING"))

  assert.equal(techRow.section, "TECHNICAL")
  assert.equal(techRow.coefficient?.toFixed(), "1200")
  assert.equal(techRow.consumption?.toFixed(), "33600")
  assert.equal(parsed.totals.tenantConsumption, "3840")
  assert.equal(parsed.totals.technicalConsumption, "33600")
  assert.equal(parsed.skippedSummaryRows.length, 1)
})

test("reconcileRecords и обезличенный отчёт: автосопоставление, проверка ИНН/договоров/помещений и маскирование ИП", () => {
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([
    ["Фактический расход электроэнергии по арендаторам за Октябрь - месяц 2026 - год"],
    ["Организация"],
    [],
    ["Наименование арендатора", "Номер счетчика", "Начальные показания", "Конечные показания", "Разность", "Коэфф. трансф", "Расход кВт / час"],
    ['ООО "Авангардпласт"', 42169471, 5510, 5638, 128, 30, 3840],
    ['ООО "Без ИНН и договора"', 555001, 100, 120, 20, 1, 20],
    ["ИП Тестов А.А. к.17", 555002, 500, null, null, 1, null],
  ])
  XLSX.utils.book_append_sheet(wb, ws, "Октябрь")
  const parsed = parseElectricityWorkbook(wb)

  const dbSnapshot = {
    buildings: [
      { id: "b-k5", name: "Корпус 5 на Планетной", address: "ул. Планетная, 30 к5" },
      { id: "b-2v", name: "ТЦ «Практика Уюта»", address: "пр-т Дзержинского, 1/4" },
    ],
    premises: [
      { id: "p-501", buildingId: "b-k5", number: "501", tenantId: null, isArchived: false },
    ],
    counterparties: [
      { id: "cp-1", name: 'ООО "Авангардпласт"', fullName: "", inn: "5401000001", isArchived: false, portalUserId: null },
      { id: "cp-2", name: 'ООО "Без ИНН и договора"', fullName: "", inn: null, isArchived: false, portalUserId: null },
    ],
    leaseContracts: [
      {
        id: "lc-1",
        counterpartyId: "cp-1",
        status: "ACTIVE",
        isArchived: false,
        premises: [{ premiseId: "p-501" }],
      },
    ],
    existingMeters: [],
  }

  const reconciled = reconcileRecords(parsed.records, dbSnapshot)
  assert.equal(reconciled[0].resolved.counterpartyId, "cp-1")
  assert.equal(reconciled[0].resolved.premiseId, "p-501")
  assert.equal(reconciled[0].resolved.buildingId, "b-k5")
  assert.equal(reconciled[0].canWriteMeter, true)
  assert.equal(reconciled[0].canWriteStartReading, true)
  assert.equal(reconciled[0].canWriteEndReading, true)
  assert.deepEqual(reconciled[0].issues, [])

  assert.equal(reconciled[1].resolved.counterpartyId, "cp-2")
  assert.ok(reconciled[1].issues.includes("MISSING_INN"))
  assert.ok(reconciled[1].issues.includes("NO_ACTIVE_LEASE_CONTRACT"))
  assert.ok(reconciled[1].issues.includes("PREMISE_NOT_FOUND"))
  assert.equal(reconciled[1].canWriteMeter, false)

  assert.equal(reconciled[2].resolved.counterpartyId, null)
  assert.ok(reconciled[2].issues.includes("MISSING_READING"))
  assert.ok(reconciled[2].issues.includes("COUNTERPARTY_NOT_FOUND"))
  assert.equal(reconciled[2].canWriteEndReading, false)

  const summary = buildSummary(reconciled, { mode: "dry-run", databaseConnected: true, period: "2026-10", previousPeriod: "2026-09" })
  const report = formatReconciliationReport(summary)
  assert.doesNotMatch(report, /Тестов/, "ФИО ИП не должно попадать в обезличенный отчёт")
  assert.doesNotMatch(report, /5401000001/, "ИНН не должен попадать в обезличенный отчёт")
  assert.match(report, /ИП \[обезличено #1\]/)
})

test("вспомогательные функции: parseCliArgs по умолчанию dry-run, extractBuildingHint, normalizeTenantKey и anonymizer", () => {
  const defaults = parseCliArgs(["--registry", "a.xlsx"])
  assert.equal(defaults.dryRun, true)
  assert.equal(defaults.apply, false)

  assert.equal(extractBuildingHint("Корпус 2В маг. Пятерочка").corpusCode, "2в")
  assert.equal(extractBuildingHint("Корпус 12 «Роботы»").corpusCode, "12")
  assert.equal(extractBuildingHint("Вставка корпуса 2Б-2В").corpusCode, null)
  assert.equal(normalizeTenantKey('ООО "Электромагнитные системы" Корп 1Б АВР'), "электромагнитные системы")
  assert.equal(normalizeTenantKey('ООО "Авангард пласт"'), "авангардпласт")

  const anon = createAnonymizer()
  assert.equal(anon("ИП Иванов И.И."), "ИП [обезличено #1]")
  assert.equal(anon("ИП Иванов И.И. к.10"), "ИП [обезличено #1]")
  assert.equal(anon("ИП Петров П.П."), "ИП [обезличено #2]")
})

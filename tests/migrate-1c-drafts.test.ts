import assert from "node:assert/strict"
import test from "node:test"
import { mapColumns } from "../scripts/migrate/lib/columns"
import { addAccountingPremises, type OtherLeaseObject } from "../scripts/migrate/lib/dataset"
import { emptyRecords, parseRows, rentalKindKey, SERVICE_BUILDING_REF, type ParseContext } from "../scripts/migrate/lib/records"

const G = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`
const T = (n: number) => `00000000-0000-0000-0000-${String(900 + n).padStart(12, "0")}`

function context(kind: ParseContext["kind"], headers: string[], extra: Partial<ParseContext> = {}): ParseContext {
  return {
    kind,
    packageId: "P-T",
    sourceId: "S2",
    sourceCode: "1c:test",
    columns: mapColumns(kind, headers),
    keyIsCode: false,
    snapshotDate: "2026-11-20",
    rentalKinds: new Set(["аренда"].map(rentalKindKey)),
    ...extra,
  }
}

const PREMISE_HEADERS = ["Ссылка", "Здание", "Номер", "Этаж", "Площадь", "ПометкаУдаления"]
const lines = (count: number) => Array.from({ length: count }, (_, index) => index + 2)

test("помещение без площади: строгий режим — ошибка, площадь берётся из ставок, иначе черновик", () => {
  const rows = [
    [G(1), G(100), "1", "2", "", "Нет"],
    [G(2), G(100), "2", "", "30", "Нет"],
    [G(3), "", "3", "1", "20", "Нет"],
  ]
  const strict = parseRows(context("premises", PREMISE_HEADERS), rows, lines(3))
  assert.equal(strict.records.length, 0)
  assert.deepEqual(strict.issues.map((item) => item.code).sort(), ["NO_AREA", "NO_FLOOR", "NO_REF"])

  const areaFallback = new Map([[G(1), { area: 42.5, packageId: "P-210" }]])
  const draft = parseRows(context("premises", PREMISE_HEADERS, { allowIncompletePremises: true, areaFallback }), rows, lines(3))
  assert.equal(draft.records.length, 3)
  assert.equal(draft.issues.filter((item) => item.level === "error").length, 0)
  const [recovered, noFloor, noBuilding] = draft.records as Array<(typeof draft.records)[number] & { area: number; incomplete: string[]; areaSource: string | null; buildingRef: string }>
  assert.deepEqual([recovered.area, recovered.areaSource, recovered.incomplete], [42.5, "P-210", []])
  assert.deepEqual(noFloor.incomplete, ["FLOOR"])
  assert.deepEqual([noBuilding.incomplete, noBuilding.buildingRef], [["BUILDING"], SERVICE_BUILDING_REF])
  assert.ok(draft.issues.some((item) => item.code === "AREA_RECOVERED"))
})

test("неарендные договоры отсеиваются до проверки даты и номера", () => {
  const headers = ["Ссылка", "Номер", "Дата", "Контрагент", "ВидДоговора"]
  const rows = [
    [G(10), "", "0100-01-01", G(200), "СПокупателем"],
    [G(11), "А-1", "2024-01-10", G(200), "Аренда"],
    [G(12), "", "", G(200), "Аренда"],
  ]
  const result = parseRows(context("contracts", headers), rows, lines(3))
  assert.equal(result.skipped.notRental, 1)
  assert.equal(result.records.length, 1)
  assert.deepEqual(result.issues.map((item) => item.code).sort(), ["NO_DATE", "NO_NUMBER"])
  assert.ok(result.issues.every((item) => item.line === 4))
})

test("договор на здание целиком и на прочий объект аренды получает скрытый объект учёта", () => {
  const records = emptyRecords()
  records.buildings.push(
    ...(parseRows(context("buildings", ["Ссылка", "Наименование", "Адрес"], { packageId: "P-203" }), [
      [G(100), "Здание тестовое", "Адрес тестовый"],
    ], lines(1)).records as typeof records.buildings),
  )
  records.contracts.push(
    ...(parseRows(context("contracts", ["Ссылка", "Номер", "Дата", "Контрагент", "ВидДоговора", "Помещения"], { packageId: "P-205" }), [
      // 1) аренда здания целиком, 2) аренда прочего объекта, 3) договор на существующее помещение
      [G(10), "А-1", "2024-01-10", G(200), "Аренда", G(100)],
      [G(11), "А-2", "2024-01-11", G(200), "Аренда", T(1)],
      [G(12), "А-3", "2024-01-12", G(200), "Аренда", G(1)],
    ], lines(3)).records as typeof records.contracts),
  )
  records.premises.push(
    ...(parseRows(context("premises", PREMISE_HEADERS, { packageId: "P-204" }), [
      [G(1), G(100), "1", "1", "20", "Нет"],
    ], lines(1)).records as typeof records.premises),
  )

  const others: OtherLeaseObject[] = [
    { key: T(1), name: "Объект тестовый", type: "Земельный участок", category: "Прочее", packageId: "P-212", sourceId: "S2", sourceCode: "1c:test", line: 2 },
    // не упомянут в договорах — объект учёта не создаётся
    { key: T(2), name: "Объект без договора", type: "Фасад", category: "Прочее", packageId: "P-212", sourceId: "S2", sourceCode: "1c:test", line: 3 },
  ]

  const counters = addAccountingPremises(records, others, new Map([["S2", "P-204"]]))
  assert.deepEqual(counters, { buildingLeases: 1, otherObjects: 1 })
  assert.equal(records.premises.length, 3)

  const buildingLease = records.premises.find((premise) => premise.key === G(100))
  assert.ok(buildingLease)
  assert.equal(buildingLease.number, "здание целиком")
  assert.equal(buildingLease.buildingRef, G(100))
  assert.deepEqual(buildingLease.incomplete, ["AREA", "FLOOR", "BUILDING_LEASE"])
  assert.equal(buildingLease.deleted, false)
  assert.ok(buildingLease.hash.length > 0)

  const otherLease = records.premises.find((premise) => premise.key === T(1))
  assert.ok(otherLease)
  assert.equal(otherLease.buildingRef, SERVICE_BUILDING_REF)
  assert.match(otherLease.number, /^объект-[0-9a-f]{8}$/)
  assert.deepEqual(otherLease.incomplete, ["BUILDING", "AREA", "FLOOR", "OTHER_LEASE_OBJECT"])
  // пакет помещений того источника: иначе ссылка из договора не найдётся в области видимости реестра
  assert.equal(otherLease.packageId, "P-204")
  assert.equal(buildingLease.packageId, "P-204")
  assert.equal(otherLease.line, 0)
  assert.equal(otherLease.purpose, "Земельный участок / Прочее")

  // существующее помещение не переписано, а объект без ссылок из договоров не создан
  const real = records.premises.find((premise) => premise.key === G(1))
  assert.equal(real?.number, "1")
  assert.deepEqual(real?.incomplete, [])
  assert.equal(records.premises.some((premise) => premise.key === T(2)), false)

  // повторный вызов не создаёт дублей
  assert.deepEqual(addAccountingPremises(records, others, new Map([["S2", "P-204"]])), { buildingLeases: 0, otherObjects: 0 })
})

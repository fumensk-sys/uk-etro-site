import assert from "node:assert/strict"
import test from "node:test"
import { mapColumns } from "../scripts/migrate/lib/columns"
import { parseRows, rentalKindKey, SERVICE_BUILDING_REF, type ParseContext } from "../scripts/migrate/lib/records"

const G = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`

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

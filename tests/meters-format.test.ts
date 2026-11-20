import assert from "node:assert/strict"
import test from "node:test"
import { buildLineBreakdown, runTotals, type TariffInfo } from "../components/meters/charge-breakdown"
import {
  currentCycle,
  cycleRangeShort,
  dateFromMessage,
  readingDeadline,
  sharesProblem,
  sharesTotal,
  suggestReadingPeriod,
} from "../components/meters/format"
import { issueAction, issueTitle } from "../components/meters/issues"

// Экраны приборов и начислений (сценарий 7): подписи периодов, доли, расшифровка строки расчёта, причины-пропуски.

test("cycle label follows the meter start day: 26 -> 26.09 - 25.10, 22 -> 22.09 - 21.10, 1 -> calendar month", () => {
  assert.equal(cycleRangeShort("2026-10", 26), "26.09 - 25.10")
  assert.equal(cycleRangeShort("2026-10", 22), "22.09 - 21.10")
  assert.equal(cycleRangeShort("2026-10", 1), "01.10 - 31.10")
  assert.equal(currentCycle("2026-11-20", 22).label, "22.10 - 21.11")
  assert.equal(currentCycle("2026-11-20", 26).label, "26.10 - 25.11")
  assert.equal(readingDeadline("2026-11", 22), "2026-12-01")
})

test("suggested reading period: previous one while it is open and empty, otherwise the current one", () => {
  assert.equal(suggestReadingPeriod("2026-11-03", 1, []), "2026-10")
  assert.equal(suggestReadingPeriod("2026-11-03", 1, [{ kind: "REGULAR", period: "2026-10", status: "CONFIRMED" }]), "2026-11")
  assert.equal(suggestReadingPeriod("2026-11-20", 1, []), "2026-11")
  assert.equal(suggestReadingPeriod("2026-11-20", 22, [{ kind: "REGULAR", period: "2026-10", status: "CONFIRMED" }]), "2026-11")
})

test("share rows: sum must be exactly 100, no repeats, positive values", () => {
  assert.equal(sharesProblem([]), null)
  assert.equal(sharesProblem([{ premiseId: "a", percent: "60" }, { premiseId: "b", percent: "40" }]), null)
  assert.equal(sharesProblem([{ premiseId: "a", percent: "60,5" }, { premiseId: "b", percent: "39,5" }]), null)
  assert.match(sharesProblem([{ premiseId: "a", percent: "60" }, { premiseId: "b", percent: "30" }]) ?? "", /90% вместо 100%/)
  assert.match(sharesProblem([{ premiseId: "a", percent: "50" }, { premiseId: "a", percent: "50" }]) ?? "", /дважды/)
  assert.match(sharesProblem([{ premiseId: "", percent: "100" }]) ?? "", /помещение/)
  assert.match(sharesProblem([{ premiseId: "a", percent: "0" }]) ?? "", /больше 0/)
  assert.equal(sharesTotal([{ premiseId: "a", percent: "33,3333" }, { premiseId: "b", percent: "66,6667" }]), 100)
})

test("boundary date is taken from the server message", () => {
  assert.equal(dateFromMessage("Тариф изменился 01.10.2026: нужно подтверждённое показание на эту дату."), "2026-10-01")
  assert.equal(dateFromMessage("Нет показания"), null)
})

test("issue texts: boundary reading names the date and offers to enter a reading; staff without right to submit get a link", () => {
  const message = "Тариф изменился 01.10.2026: нужно подтверждённое показание на эту дату."
  assert.equal(issueTitle("NO_BOUNDARY_READING", message), "Нет показаний на 01.10 - внесите показание на границе периода")
  assert.equal(issueTitle("NO_TARIFF", ""), "Нет действующего тарифа")
  const line = { issueCode: "NO_BOUNDARY_READING", issueMessage: message, meter: { id: "m1" } }
  assert.deepEqual(issueAction(line, true), { kind: "reading", boundaryDate: "2026-10-01", label: "Внести показание" })
  assert.deepEqual(issueAction(line, false), { kind: "link", href: "/admin/meters/m1", label: "Открыть прибор" })
  assert.deepEqual(issueAction({ ...line, issueCode: "NO_TARIFF" }, true), { kind: "link", href: "/admin/tariffs", label: "Открыть тарифы" })
  assert.equal(issueTitle("UNKNOWN_CODE", ""), "Расчёт невозможен")
})

const TARIFF_OLD: TariffInfo = { id: "t1", version: 1, price: "2345.6700", vatRate: "22", priceWithVat: "2861.72", validFrom: "2026-01-01", validTo: "2026-09-30", component: "" }
const TARIFF_NEW: TariffInfo = { id: "t2", version: 1, price: "2481.0300", vatRate: "22", priceWithVat: "3026.86", validFrom: "2026-10-01", validTo: null, component: "" }
const tariffs = new Map([TARIFF_OLD, TARIFF_NEW].map((tariff) => [tariff.id, tariff]))

test("charge breakdown: tariff change inside the period gives two slices with reading values, VAT and the change date", () => {
  const breakdown = buildLineBreakdown(
    {
      status: "OK",
      sharePercent: "60",
      consumption: "3.8868",
      amount: "11655.81",
      details: {
        priceBasis: "GROSS",
        meterConsumption: "6.478",
        opening: { type: "READING", date: "2026-09-25", value: "207.904" },
        closing: { type: "READING", date: "2026-10-25", value: "214.382" },
        eventIds: [],
        splitByDays: false,
        tariffs: [
          { tariffId: "t1", tariffVersion: 1, price: "2861.72", days: 6, consumption: "1.1", amount: "3147.89" },
          { tariffId: "t2", tariffVersion: 1, price: "3026.86", days: 24, consumption: "5.378", amount: "16278.46" },
        ],
      },
    },
    tariffs,
  )
  assert.equal(breakdown.hasValues, true)
  assert.equal(breakdown.slices.length, 2)
  const [first, second] = breakdown.slices
  assert.deepEqual([first.from, first.to, first.previous, first.current], ["2026-09-25", "2026-10-01", "207.904", "209.004"])
  assert.deepEqual([second.from, second.to, second.previous, second.current], ["2026-10-01", "2026-10-25", "209.004", "214.382"])
  assert.equal(first.coefficient, "1")
  assert.deepEqual([first.priceNet, first.vatRate, first.priceGross], ["2345.6700", "22", "2861.72"])
  assert.equal(first.amountGross, "3147.89")
  assert.equal(first.amountNet, "2580.24")
  assert.equal(first.amountVat, "567.65")
  assert.deepEqual(breakdown.tariffChanges, ["2026-10-01"])
  assert.equal(breakdown.share?.percent, "60")
  assert.equal(breakdown.total.gross, "11655.81")
  assert.ok(breakdown.total.net)
  assert.equal(
    breakdown.total.vat,
    (Math.round((Number(breakdown.total.gross) - Number(breakdown.total.net)) * 100) / 100).toFixed(2),
  )
})

test("charge breakdown: coefficient comes from consumption, a replacement or a day split hides per-slice readings", () => {
  const base = {
    status: "OK" as const,
    sharePercent: null,
    consumption: "3540",
    amount: "27682.80",
  }
  const single = buildLineBreakdown(
    {
      ...base,
      details: {
        meterConsumption: "3540",
        opening: { type: "READING", date: "2026-10-01", value: "12406" },
        closing: { type: "READING", date: "2026-11-01", value: "12524" },
        tariffs: [{ tariffId: "t2", tariffVersion: 1, price: "7.82", days: 31, consumption: "3540", amount: "27682.80" }],
      },
    },
    new Map([["t2", { ...TARIFF_NEW, price: "6.4100", priceWithVat: "7.82" }]]),
  )
  assert.equal(single.slices[0].coefficient, "30")
  assert.deepEqual([single.slices[0].previous, single.slices[0].current], ["12406", "12524"])
  assert.equal(single.slices[0].amountNet, "22691.40")
  assert.deepEqual(single.tariffChanges, [])

  const replaced = buildLineBreakdown(
    { ...base, details: { meterConsumption: "48.8", eventIds: ["e1"], opening: { type: "READING", value: "905" }, closing: { type: "READING", value: "41.3" }, tariffs: [{ tariffId: "t2", tariffVersion: 1, price: "7.82", days: 31, consumption: "48.8", amount: "381.62" }] } },
    tariffs,
  )
  assert.equal(replaced.hasValues, false)
  assert.equal(replaced.slices[0].previous, null)

  const unknownTariff = buildLineBreakdown(
    { ...base, details: { meterConsumption: "3540", opening: { type: "READING", date: "2026-10-01", value: "12406" }, closing: { type: "READING", date: "2026-11-01", value: "12524" }, tariffs: [{ tariffId: "gone", tariffVersion: 3, price: "7.82", days: 31, consumption: "3540", amount: "27682.80" }] } },
    new Map(),
  )
  assert.equal(unknownTariff.slices[0].amountNet, null)
  assert.equal(unknownTariff.total.net, null)
  assert.equal(unknownTariff.total.gross, "27682.80")
})

test("run totals: gross as the server computed it, net and VAT only when every line is known", () => {
  const line = (net: string | null, gross: string) => ({
    slices: [],
    hasValues: false,
    splitByDays: false,
    tariffChanges: [],
    share: null,
    total: { consumption: "1", net, vat: null, gross },
    billed: true,
    carriedOver: [],
  })
  assert.deepEqual(runTotals("122.00", [line("100.00", "122.00")]), { consumption: null, net: "100.00", vat: "22.00", gross: "122.00" })
  assert.equal(runTotals("122.00", [line(null, "122.00")]).net, null)
  assert.equal(runTotals("0.00", []).net, null)
})

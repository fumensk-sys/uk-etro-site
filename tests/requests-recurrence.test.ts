import assert from "node:assert/strict"
import test from "node:test"
import {
  DEFAULT_RECURRENCE_SETTINGS,
  nextOccurrence,
  parseRecurrenceSettings,
  shiftToBusinessDay,
  type NextOccurrence,
  type RecurrenceSettings,
} from "@/lib/requests/recurrence"

// Новосибирск, UTC+7: 10:00 местного = 03:00 UTC.
const nsk = (iso: string) => new Date(`${iso}T10:00:00+07:00`)
const local = (date: Date) => date.toLocaleString("sv-SE", { timeZone: "Asia/Novosibirsk" })

function chain(start: Date, steps: number, settings: RecurrenceSettings = DEFAULT_RECURRENCE_SETTINGS) {
  const out: string[] = []
  let nominal = start
  let anchorDay: number | null = null
  for (let i = 0; i < steps; i += 1) {
    const next: NextOccurrence = nextOccurrence({ nominal, anchorDay, recurrence: "MONTHLY", settings })!
    out.push(local(next.deadline))
    nominal = next.nominal
    anchorDay = next.anchorDay
  }
  return out
}

test("месячная задача 31-го: прижатие к концу месяца без дрейфа (CLAMP_TO_MONTH_END)", () => {
  assert.deepEqual(chain(nsk("2027-01-31"), 4), [
    "2027-02-28 10:00:00",
    "2027-03-31 10:00:00",
    "2027-04-30 10:00:00",
    "2027-05-31 10:00:00",
  ])
})

test("29 и 30 число: февраль високосного и обычного года", () => {
  assert.deepEqual(chain(nsk("2028-01-30"), 2), ["2028-02-29 10:00:00", "2028-03-30 10:00:00"])
  assert.deepEqual(chain(nsk("2027-01-29"), 2), ["2027-02-28 10:00:00", "2027-03-29 10:00:00"])
})

test("NEXT_MONTH_FIRST_DAY: 31-е без такого дня переносится на 1-е следующего месяца", () => {
  const settings = parseRecurrenceSettings({ monthEndRule: "NEXT_MONTH_FIRST_DAY" })
  assert.deepEqual(chain(nsk("2027-01-31"), 2, settings), ["2027-03-01 10:00:00", "2027-03-31 10:00:00"])
})

test("перенос на рабочий день двигает срок, но не номинальную дату", () => {
  const settings = parseRecurrenceSettings({ businessDayShift: "NEXT_BUSINESS_DAY" })
  // 31.07.2027 — суббота → понедельник 02.08; дальше от номинала 31-го: 31.08.2027 — вторник.
  assert.deepEqual(chain(nsk("2027-06-30"), 3, settings).slice(0), ["2027-07-30 10:00:00", "2027-08-30 10:00:00", "2027-09-30 10:00:00"])
  const sat = nextOccurrence({ nominal: nsk("2027-06-30"), anchorDay: 31, recurrence: "MONTHLY", settings })!
  assert.equal(local(sat.nominal), "2027-07-31 10:00:00")
  assert.equal(local(sat.deadline), "2027-08-02 10:00:00")
  const back = shiftToBusinessDay(sat.nominal, { ...settings, businessDayShift: "PREVIOUS_BUSINESS_DAY" })
  assert.equal(local(back), "2027-07-30 10:00:00")
})

test("праздники из настроек тоже нерабочие", () => {
  const settings = parseRecurrenceSettings({ businessDayShift: "NEXT_BUSINESS_DAY", holidays: ["2027-01-01", "2027-01-04", "2027-01-05"] })
  assert.equal(local(shiftToBusinessDay(nsk("2027-01-01"), settings)), "2027-01-06 10:00:00")
})

test("недельная задача: +7 дней с тем же временем суток", () => {
  const next = nextOccurrence({ nominal: nsk("2027-12-29"), anchorDay: null, recurrence: "WEEKLY" })!
  assert.equal(local(next.deadline), "2028-01-05 10:00:00")
  assert.equal(next.anchorDay, null)
})

test("без периодичности итерации нет; неверные настройки заменяются значениями по умолчанию", () => {
  assert.equal(nextOccurrence({ nominal: nsk("2027-01-01"), anchorDay: null, recurrence: "NONE" }), null)
  const parsed = parseRecurrenceSettings({ monthEndRule: "WHATEVER", timeZone: "Mars/Olympus" })
  assert.equal(parsed.monthEndRule, "CLAMP_TO_MONTH_END")
  assert.equal(parsed.timeZone, "Asia/Novosibirsk")
})

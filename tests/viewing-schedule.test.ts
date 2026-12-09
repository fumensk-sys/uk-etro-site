import assert from "node:assert/strict"
import test from "node:test"
import {
  VIEWING_TIME_SLOTS,
  formatViewingPreference,
  getUpcomingViewingDays,
} from "../lib/viewing-schedule"

test("getUpcomingViewingDays возвращает ровно 10 рабочих дней без сб/вс по Asia/Novosibirsk", () => {
  // Понедельник 2026-12-14 04:00 UTC = 11:00 Asia/Novosibirsk (до 17:00 → понедельник включён)
  const monMorning = new Date("2026-12-14T04:00:00Z")
  const days = getUpcomingViewingDays(monMorning, 10)
  assert.equal(days.length, 10)
  assert.equal(days[0].isoDate, "2026-12-14")
  assert.equal(days[0].shortLabel, "пн, 14 дек")
  // 5-й день — пятница 18 дек, 6-й — понедельник 21 дек (суббота 19 и воскресенье 20 пропущены)
  assert.equal(days[4].isoDate, "2026-12-18")
  assert.equal(days[5].isoDate, "2026-12-21")
  for (const d of days) {
    assert.doesNotMatch(d.shortLabel, /^(сб|вс),/)
  }
})

test("в пятницу после 17:00 по Новосибирску переносит первый слот на понедельник", () => {
  // Пятница 2026-12-18 10:30 UTC = 17:30 Asia/Novosibirsk
  const friEvening = new Date("2026-12-18T10:30:00Z")
  const days = getUpcomingViewingDays(friEvening, 5)
  assert.equal(days[0].isoDate, "2026-12-21")
  assert.equal(days[0].shortLabel, "пн, 21 дек")
})

test("учитывает смену суток UTC+7 (поздний вечер UTC = уже следующий день в Новосибирске)", () => {
  // Воскресенье 2026-12-13 20:00 UTC = Понедельник 2026-12-14 03:00 Asia/Novosibirsk
  const sunLateUtc = new Date("2026-12-13T20:00:00Z")
  const days = getUpcomingViewingDays(sunLateUtc, 3)
  assert.equal(days[0].isoDate, "2026-12-14")
})

test("formatViewingPreference формирует понятную русскую строку", () => {
  const day = getUpcomingViewingDays(new Date("2026-12-14T04:00:00Z"), 1)[0]
  assert.equal(
    formatViewingPreference(day, VIEWING_TIME_SLOTS[1]),
    "Удобное время просмотра: понедельник, 14 декабря, 12:00–15:00 (Новосибирск).",
  )
  assert.equal(formatViewingPreference(null, null), "")
})

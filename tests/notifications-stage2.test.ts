import assert from "node:assert/strict"
import test from "node:test"
import {
  DEFAULT_DEADLINE_SETTINGS,
  applyStoredDeadlineSettings,
  deadlineSettingsSchema,
  readDeadlineSettings,
  toStoredDeadlineSettings,
} from "../lib/notifications/deadlines/settings"
import { EVENT_DEFINITIONS, type NotificationEventType } from "../lib/notifications/events"
import { pushPayload } from "../lib/notifications/push/sender"
import { findSetting, SETTING_DEFINITIONS } from "../lib/settings/registry"

test("deadline defaults follow the settings protocol: 08:00–17:00 Mon–Fri, escalation after 120 working minutes, reminder 2 h", () => {
  assert.deepEqual(toStoredDeadlineSettings(DEFAULT_DEADLINE_SETTINGS), {
    reminderLeadMinutes: 120,
    unacceptedMinutes: 120,
    workHours: "08:00-17:00",
    workDays: [1, 2, 3, 4, 5],
    overdueRepeatHours: 0,
    overdueLookbackHours: 24,
    timeZone: "Asia/Novosibirsk",
  })
  assert.deepEqual(toStoredDeadlineSettings(readDeadlineSettings({})), toStoredDeadlineSettings(DEFAULT_DEADLINE_SETTINGS))
})

test("stored deadline settings override env and defaults field by field; broken fields are ignored", () => {
  const base = readDeadlineSettings({ NOTIFY_UNACCEPTED_MINUTES: "60" })
  const applied = applyStoredDeadlineSettings(base, { workHours: "09:00-18:00", unacceptedMinutes: 240, workDays: [9], timeZone: "Nowhere/City" })
  assert.deepEqual(
    [applied.workStartMinute, applied.workEndMinute, applied.unacceptedWorkingMinutes, [...applied.workDays], applied.timeZone],
    [540, 1080, 240, [1, 2, 3, 4, 5], "Asia/Novosibirsk"],
  )
  assert.equal(applyStoredDeadlineSettings(base, null).unacceptedWorkingMinutes, 60, "без записи в БД действует окружение")
  assert.equal(deadlineSettingsSchema.safeParse({ unknown: 1 }).success, false)
  assert.equal(deadlineSettingsSchema.safeParse({ workHours: "17:00-08:00" }).success, false)
})

test("settings registry: only known keys, each with a strict schema", () => {
  assert.deepEqual(
    SETTING_DEFINITIONS.map((item) => item.key),
    ["notifications.deadlines", "requests.recurrence", "billing.rules", "mail.mailbox_tags", "mail.domain_autolink_rules"],
  )
  assert.equal(findSetting("anything.else"), undefined)
  for (const item of SETTING_DEFINITIONS) assert.equal(item.schema.safeParse({ notAField: true }).success, false, item.key)
  assert.equal(findSetting("requests.recurrence")?.schema.safeParse({ monthEndRule: "CLAMP_TO_MONTH_END" }).success, true)
})

test("push text is neutral: fixed per event type, no template variables, internal links only", () => {
  for (const type of Object.keys(EVENT_DEFINITIONS) as NotificationEventType[]) {
    const payload = pushPayload({ eventType: type, link: "/employee/requests/r1", notificationId: "n1" })
    assert.deepEqual(Object.keys(payload).sort(), ["body", "tag", "title", "url"], type)
    assert.equal(payload.title, "ООО «УК ЭТРО»")
    assert.equal(payload.body, EVENT_DEFINITIONS[type].push)
    assert.doesNotMatch(payload.body, /\{\{|\}\}|@|\d{3,}|₽|руб/i, `${type}: в push не должно быть подстановок, адресов, сумм и номеров`)
    assert.ok(payload.body.length <= 60, type)
  }
  for (const link of ["https://evil.example/x", "//evil.example", "javascript:alert(1)", null]) {
    assert.equal(pushPayload({ eventType: "request.created", link, notificationId: "n" }).url, "/")
  }
  assert.equal(pushPayload({ eventType: "unknown.event", link: null, notificationId: "n" }).body, "Новое уведомление")
})

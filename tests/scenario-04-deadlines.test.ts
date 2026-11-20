/**
 * Сценарий 4 ТЗ 5.1 «Назначение и сроки». Критерий: переназначение сохраняет
 * историю; проверены напоминание за два часа, непринятие и просрочка.
 * Завершение останавливает новые напоминания, повтор обработчика не дублирует
 * событие.
 *
 * Время фиктивное, часовой пояс — Новосибирск (UTC+7). История
 * переназначения — зона чата 3 (`RequestEvent`); эскалация непринятия на
 * данных включится вместе с машиной состояний платформы (время назначения).
 */
import assert from "node:assert/strict"
import test from "node:test"
import { planDeadlineEvents, type TrackedRequest } from "../lib/notifications/deadlines/planner"
import { DEFAULT_DEADLINE_SETTINGS, readDeadlineSettings } from "../lib/notifications/deadlines/settings"
import { workingMinutesBetween } from "../lib/notifications/deadlines/working-time"
import { runDeadlineCheck } from "../lib/notifications/deadlines/job"
import { notificationKey, type DomainEvent } from "../lib/notifications/events"
import { createNotifier } from "../lib/notifications/service"
import type { NewEvent, NotificationStore } from "../lib/notifications/store"
import { createJobRegistry } from "../lib/scheduler/registry"
import { createScheduler, type SchedulerStore } from "../lib/scheduler/run"

test("С4: повтор обработчика не дублирует событие (ключ «событие + объект + срок»)", async () => {
  const events: NewEvent[] = []
  const store: NotificationStore = {
    async findRule() {
      return null
    },
    async findRequestContext(id) {
      return {
        id,
        subject: "Протечка",
        authorId: "tenant",
        assigneeId: "worker",
        assigneeName: null,
        departmentId: null,
        dueAt: new Date("2026-10-06T12:00:00.000Z"),
        status: "IN_PROGRESS",
        premiseLabel: null,
      }
    },
    async findUsersByIds(ids) {
      return ids.map((id) => ({ id, role: "EMPLOYEE", email: `${id}@example.test`, firstName: id, lastName: "" }))
    },
    async findUsersByRoles() {
      return []
    },
    async findDepartmentHeadIds() {
      return []
    },
    async transaction(fn) {
      return fn({
        async insertEvent(event) {
          if (events.some((row) => row.idempotencyKey === event.idempotencyKey)) return false
          events.push(event)
          return true
        },
        async insertNotifications() {},
        async insertDeliveries() {},
        async insertOutbox() {},
      })
    },
  }
  const notify = createNotifier({ store, enabled: () => true })
  const dueAt = new Date("2026-10-06T12:00:00.000Z")
  const reminder = {
    type: "request.deadlineApproaching" as const,
    requestId: "r1",
    assigneeId: "worker",
    dueAt,
    idempotencyKey: notificationKey("request.deadlineApproaching", "r1", dueAt),
  }

  // Обработчик напоминаний — задача планировщика; её слот запускается один раз,
  // а повторный (или пропущенный и догнанный) запуск не создаёт второго события.
  const runs = new Map<string, string>()
  const schedulerStore: SchedulerStore = {
    async tryAcquireLease() {
      return true
    },
    async releaseLease() {},
    async claimRun({ jobKey, scheduledFor }) {
      const key = `${jobKey}:${scheduledFor.toISOString()}`
      if (runs.has(key)) return null
      runs.set(key, "RUNNING")
      return key
    },
    async finishRun({ id, status }) {
      runs.set(id, status)
    },
  }
  const registry = createJobRegistry()
  registry.register({
    key: "test.reminders",
    description: "Напоминания о сроке",
    schedule: { every: "1m" },
    run: async () => {
      await notify(reminder)
    },
  })
  const scheduler = createScheduler({
    store: schedulerStore,
    jobs: registry.list,
    clock: () => new Date("2026-10-06T10:00:30.000Z"),
    useLease: false,
  })
  await scheduler.tick({ wait: true })
  await scheduler.tick({ wait: true })
  // Обработчик вызван вручную повторно — например, после сбоя — дубля нет.
  assert.deepEqual(await notify(reminder), { status: "duplicate" })
  assert.equal(events.length, 1)
  assert.equal(runs.size, 1)
})

test("С4: события сроков есть в перечне и несут срок для ключа идемпотентности", () => {
  for (const type of ["request.deadlineApproaching", "request.overdue", "request.unaccepted"] as const) {
    const key = notificationKey(type, "r1", new Date("2026-10-06T12:00:00.000Z"))
    assert.equal(key, `${type}:r1:2026-10-06T12:00:00.000Z`)
  }
})

const settings = DEFAULT_DEADLINE_SETTINGS
const DUE = new Date("2026-10-06T12:00:00.000Z") // 19:00 по Новосибирску, вторник

function tracked(overrides: Partial<TrackedRequest> = {}): TrackedRequest {
  return {
    id: "r1",
    status: "IN_PROGRESS",
    assigneeId: "worker",
    departmentId: "dep1",
    dueAt: DUE,
    assignedAt: null,
    accepted: true,
    ...overrides,
  }
}

const types = (now: Date, request: TrackedRequest = tracked()) => planDeadlineEvents([request], now, settings).map((event) => event.type)

test("С4: напоминание исполнителю за два часа до срока", () => {
  assert.deepEqual(types(new Date(DUE.getTime() - 2 * 3_600_000 - 60_000)), [])
  const events = planDeadlineEvents([tracked()], new Date(DUE.getTime() - 2 * 3_600_000), settings)
  assert.deepEqual(
    events.map((event) => [event.type, event.idempotencyKey]),
    [["request.deadlineApproaching", notificationKey("request.deadlineApproaching", "r1", DUE)]],
  )
  // Без исполнителя напоминать некому.
  assert.deepEqual(types(new Date(DUE.getTime() - 3_600_000), tracked({ assigneeId: null })), [])
})

test("С4: если при назначении до срока меньше двух часов — напоминание сразу при назначении", async () => {
  const keys: string[] = []
  const recipients: string[][] = []
  const store: NotificationStore = {
    async findRule() {
      return null
    },
    async findRequestContext(id) {
      return { id, subject: "Протечка", authorId: "tenant", assigneeId: "worker", assigneeName: null, departmentId: null, dueAt: DUE, status: "NEW", premiseLabel: null }
    },
    async findUsersByIds(ids) {
      return ids.map((id) => ({ id, role: "EMPLOYEE", email: `${id}@example.test`, firstName: id, lastName: "" }))
    },
    async findUsersByRoles() {
      return []
    },
    async findDepartmentHeadIds() {
      return ["head"]
    },
    async transaction(fn) {
      return fn({
        async insertEvent(event) {
          if (event.idempotencyKey && keys.includes(event.idempotencyKey)) return false
          keys.push(event.idempotencyKey ?? event.type)
          return true
        },
        async insertNotifications(rows) {
          recipients.push(rows.map((row) => row.userId))
        },
        async insertDeliveries() {},
        async insertOutbox() {},
      })
    },
  }
  const now = new Date(DUE.getTime() - 90 * 60_000)
  const notify = createNotifier({ store, enabled: () => true, clock: () => now })
  await notify({ type: "request.assigned", requestId: "r1", assigneeId: "worker", actorId: "head" })
  const reminderKey = notificationKey("request.deadlineApproaching", "r1", DUE)
  assert.ok(keys.includes(reminderKey), "напоминание создано сразу при назначении")
  assert.deepEqual(recipients.at(-1), ["worker"])

  // Задача планировщика через минуту не дублирует его.
  const report = await runDeadlineCheck(
    { source: { findTracked: async () => [tracked({ status: "NEW" })] }, notify: (event: DomainEvent) => notify(event), settings: () => settings },
    new Date(now.getTime() + 60_000),
  )
  assert.deepEqual([report.created, report.duplicates], [0, 1])

  // Если до срока больше двух часов — при назначении напоминания нет.
  keys.length = 0
  const early = createNotifier({ store, enabled: () => true, clock: () => new Date(DUE.getTime() - 5 * 3_600_000) })
  await early({ type: "request.reassigned", requestId: "r1", assigneeId: "worker", actorId: "head" })
  assert.equal(keys.includes(reminderKey), false)
})

test("С4: непринятая заявка эскалируется руководителю по порогу с учётом рабочего времени", () => {
  // Назначена в пятницу 16:30 по Новосибирску; рабочее время 08:00–17:00, порог 120 рабочих минут (протокол настройки).
  const assignedAt = new Date("2026-10-09T09:30:00.000Z")
  const request = tracked({ status: "ASSIGNED", accepted: false, assignedAt, dueAt: new Date("2026-10-20T10:00:00.000Z") })
  assert.deepEqual(types(new Date("2026-10-09T11:30:00.000Z"), request), [], "пятница 18:30 — прошло 30 рабочих минут")
  assert.deepEqual(types(new Date("2026-10-11T05:00:00.000Z"), request), [], "воскресенье не в счёт")
  assert.deepEqual(types(new Date("2026-10-12T02:29:00.000Z"), request), [], "понедельник 09:29 — 119 минут")
  const events = planDeadlineEvents([request], new Date("2026-10-12T02:30:00.000Z"), settings)
  assert.deepEqual(events.map((event) => event.type), ["request.unaccepted"])
  assert.equal(events[0].idempotencyKey, notificationKey("request.unaccepted", "r1", assignedAt))
  assert.equal(workingMinutesBetween(assignedAt, new Date("2026-10-12T02:30:00.000Z"), settings), 120)
})

test("С4: принятие останавливает эскалацию непринятия, но не контроль срока", () => {
  const assignedAt = new Date(DUE.getTime() - 26 * 3_600_000)
  const accepted = tracked({ status: "ACCEPTED", accepted: true, assignedAt })
  assert.deepEqual(types(new Date(DUE.getTime() - 3 * 3_600_000), accepted), [])
  assert.deepEqual(types(new Date(DUE.getTime() - 3_600_000), accepted), ["request.deadlineApproaching"])
  assert.deepEqual(types(new Date(DUE.getTime() + 60_000), accepted), ["request.overdue"])
})

test("С4: просрочка уходит руководителю один раз на срок; новый срок — новое уведомление", () => {
  const after = new Date(DUE.getTime() + 5 * 60_000)
  const [overdue] = planDeadlineEvents([tracked()], after, settings)
  assert.equal(overdue.type, "request.overdue")
  assert.equal(overdue.departmentId, "dep1")
  const later = planDeadlineEvents([tracked()], new Date(DUE.getTime() + 3 * 3_600_000), settings)
  assert.equal(later[0].idempotencyKey, overdue.idempotencyKey, "тот же ключ — повторного уведомления не будет")
  const extended = new Date(DUE.getTime() + 24 * 3_600_000)
  const [moved] = planDeadlineEvents([tracked({ dueAt: extended })], new Date(extended.getTime() + 60_000), settings)
  assert.notEqual(moved.idempotencyKey, overdue.idempotencyKey)
  // Повтор по настройке: каждые 4 часа — новый ключ.
  const repeating = { ...settings, overdueRepeatMs: 4 * 3_600_000 }
  const first = planDeadlineEvents([tracked()], after, repeating)[0].idempotencyKey
  const second = planDeadlineEvents([tracked()], new Date(DUE.getTime() + 4 * 3_600_000 + 60_000), repeating)[0].idempotencyKey
  assert.notEqual(first, second)
  // Давние просрочки (старше окна) при первом включении не рассылаются.
  assert.deepEqual(types(new Date(DUE.getTime() + 25 * 3_600_000)), [])
})

test("С4: завершённая или отменённая заявка не порождает новых напоминаний", () => {
  for (const status of ["DONE", "CANCELLED", "REJECTED"]) {
    for (const at of [DUE.getTime() - 3_600_000, DUE.getTime() + 60_000]) {
      assert.deepEqual(types(new Date(at), tracked({ status, accepted: false, assignedAt: new Date(DUE.getTime() - 48 * 3_600_000) })), [], status)
    }
  }
})

test("С4: параметры сроков настраиваются без правки кода", () => {
  const custom = readDeadlineSettings({
    NOTIFY_REMINDER_LEAD_MINUTES: "60",
    NOTIFY_UNACCEPTED_MINUTES: "30",
    NOTIFY_WORK_HOURS: "08:30-17:30",
    NOTIFY_WORK_DAYS: "1-6",
    NOTIFY_OVERDUE_REPEAT_HOURS: "2",
  })
  assert.deepEqual(
    [custom.reminderLeadMs, custom.unacceptedWorkingMinutes, custom.workStartMinute, custom.workEndMinute, [...custom.workDays], custom.overdueRepeatMs],
    [3_600_000, 30, 510, 1050, [1, 2, 3, 4, 5, 6], 7_200_000],
  )
  const fallback = readDeadlineSettings({ NOTIFY_WORK_HOURS: "18:00-09:00", NOTIFY_WORK_DAYS: "8", NOTIFY_REMINDER_LEAD_MINUTES: "abc" })
  assert.deepEqual([fallback.workStartMinute, fallback.workEndMinute, [...fallback.workDays], fallback.reminderLeadMs], [480, 1020, [1, 2, 3, 4, 5], 7_200_000])
  assert.equal(readDeadlineSettings({}).timeZone, "Asia/Novosibirsk")
})

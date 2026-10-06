/**
 * Сценарий 4 ТЗ 5.1 «Назначение и сроки». Критерий: переназначение сохраняет
 * историю; проверены напоминание за два часа, непринятие и просрочка.
 * Завершение останавливает новые напоминания, повтор обработчика не дублирует
 * событие.
 *
 * Сейчас проверяется идемпотентность (планировщик и `notify()`). Напоминания,
 * эскалация и просрочка — следующий этап модуля (Н3, план чата 4); до него
 * пункты отмечены как todo, а не как пройденные. История переназначения —
 * зона чата 3 (`RequestEvent`).
 */
import assert from "node:assert/strict"
import test from "node:test"
import { notificationKey } from "../lib/notifications/events"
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

test.todo("С4: напоминание исполнителю за два часа до срока (Н3)")
test.todo("С4: если при назначении до срока меньше двух часов — напоминание сразу при назначении (Н3)")
test.todo("С4: непринятая заявка эскалируется руководителю по порогу с учётом рабочего времени (Н3)")
test.todo("С4: просрочка уходит руководителю; принятие не останавливает контроль срока (Н3)")
test.todo("С4: завершённая или отменённая заявка не порождает новых напоминаний (Н3)")

test("С4: события сроков есть в перечне и несут срок для ключа идемпотентности", () => {
  for (const type of ["request.deadlineApproaching", "request.overdue", "request.unaccepted"] as const) {
    const key = notificationKey(type, "r1", new Date("2026-10-06T12:00:00.000Z"))
    assert.equal(key, `${type}:r1:2026-10-06T12:00:00.000Z`)
  }
})

import { randomUUID } from "node:crypto"
import type { APIRequestContext } from "@playwright/test"
import type { PrismaClient } from "@prisma/client"
import { SAME_ORIGIN } from "../fixtures/auth"
import { ACCOUNTS, IDS } from "../fixtures/data"
import { isFeatureOn } from "../fixtures/env"
import { expect, knownDefect, test } from "../fixtures/test"

/**
 * Повторяющаяся плановая задача УК (`isPlanned`, `recurrence`): когда очередная итерация выполнена,
 * появляется следующая со сроком на период позже.
 *
 * Решение PM 06.11 (decisions.md): следующую итерацию создаёт платформа при переходе в DONE любым маршрутом
 * (кабинет сотрудника, старый экран /admin/requests), с подразделением и тем же исполнителем, назначенным через
 * `transition("assign")`: задача приходит мастеру «Назначенной», и он может её принять. С выключенным кабинетом
 * (флаги production) следующая итерация создаётся, как в Этапе 1, при «Выполнена» на старом экране.
 * Срок месячной итерации (прижатие к концу месяца) проверяют юнит-тесты платформы чата 1.
 */

const JSON_HEADERS = { ...SAME_ORIGIN, "Content-Type": "application/json" }
const DAY = 24 * 60 * 60 * 1000

const NEXT_ITERATION_DEFECT =
  "Следующую итерацию создаёт только старый PATCH /api/requests/[id]/status (app/api/requests/[id]/status/route.ts): " +
  "без подразделения, а при завершении в кабинете её нет совсем. По решению PM 06.11 итерацию создаёт платформа " +
  "в малом PR чата 1 (legacy-assign). Отметку снимают в том PR, после которого тест проходит."

function plannedTask(db: PrismaClient, subject: string) {
  return db.request.create({
    data: {
      departmentId: IDS.departmentA,
      premiseId: IDS.premiseTenantA,
      authorId: ACCOUNTS.admin.id,
      assignedToId: ACCOUNTS.employee.id,
      type: "GENERAL",
      priority: "MEDIUM",
      subject,
      description: "Плановый осмотр щитовой.",
      status: "IN_PROGRESS",
      slaDeadline: new Date(Date.now() + DAY),
      isPlanned: true,
      recurrence: "WEEKLY",
    },
  })
}

/** Все итерации, кроме исходной: тема задачи с меткой теста уникальна. */
function nextIterations(db: PrismaClient, task: { id: string; subject: string }) {
  return db.request.findMany({
    where: { subject: task.subject, id: { not: task.id } },
    select: {
      id: true,
      status: true,
      departmentId: true,
      assignedToId: true,
      isPlanned: true,
      recurrence: true,
      slaDeadline: true,
    },
  })
}

/** Ровно одна следующая итерация, на неделю позже, у того же подразделения и мастера, «Назначена» через машину состояний. */
async function expectAssignedNextIteration(db: PrismaClient, task: { id: string; subject: string; slaDeadline: Date }) {
  const next = await nextIterations(db, task)
  expect(next, "ровно одна следующая итерация").toHaveLength(1)
  const [iteration] = next
  expect(iteration, "подразделение, исполнитель и статус следующей итерации").toMatchObject({
    departmentId: IDS.departmentA,
    assignedToId: ACCOUNTS.employee.id,
    status: "ASSIGNED",
    isPlanned: true,
    recurrence: "WEEKLY",
  })
  expect(Math.round((iteration.slaDeadline.getTime() - task.slaDeadline.getTime()) / DAY), "срок на неделю позже").toBe(7)
  const assigned = await db.requestEvent.findFirst({ where: { requestId: iteration.id, action: "assign" }, select: { toStatus: true } })
  expect(assigned, "назначение записано в историю следующей итерации").toEqual({ toStatus: "ASSIGNED" })
  return iteration
}

function cabinetAction(employee: APIRequestContext, id: string, action: string, payload: Record<string, unknown> = {}) {
  return employee.post(`/api/employee/tasks/${id}/actions`, {
    headers: JSON_HEADERS,
    data: { action, idempotencyKey: randomUUID(), payload },
  })
}

test.describe("плановая задача: следующая итерация", () => {
  test("мастер завершил плановую задачу в кабинете: следующая итерация «Назначена» ему же в том же подразделении", async ({ apiAs, db, tag }) => {
    test.skip(!isFeatureOn("EMPLOYEE_CABINET"), "без кабинета сотрудника действует линия Этапа 1, её проверяет тест ниже")
    knownDefect(NEXT_ITERATION_DEFECT)
    const task = await plannedTask(db, `E2E: плановая задача, кабинет ${tag}`)
    const employee = await apiAs("employee")
    const completed = await cabinetAction(employee, task.id, "complete", { acceptance: "ABSENT", acceptanceReason: "Арендатора нет на месте" })
    expect(completed.status(), await completed.text()).toBe(200)

    const iteration = await expectAssignedNextIteration(db, task)
    const accepted = await cabinetAction(employee, iteration.id, "accept")
    expect(accepted.status(), await accepted.text()).toBe(200)
    expect((await db.request.findUniqueOrThrow({ where: { id: iteration.id }, select: { status: true } })).status, "мастер принял следующую итерацию").toBe("ACCEPTED")
  })

  test("администратор поставил «Выполнена» на старом экране: следующая итерация одна, с подразделением и мастером", async ({ apiAs, db, tag }) => {
    test.skip(!isFeatureOn("EMPLOYEE_CABINET"), "без кабинета сотрудника действует линия Этапа 1, её проверяет тест ниже")
    knownDefect(NEXT_ITERATION_DEFECT)
    const task = await plannedTask(db, `E2E: плановая задача, старый экран ${tag}`)
    const admin = await apiAs("admin")
    const done = await admin.patch(`/api/requests/${task.id}/status`, { headers: JSON_HEADERS, data: { status: "done" } })
    expect(done.status(), await done.text()).toBe(200)
    await expectAssignedNextIteration(db, task)
  })

  test("без кабинета сотрудника следующая итерация создаётся, как в Этапе 1", async ({ apiAs, db, tag }) => {
    test.skip(isFeatureOn("EMPLOYEE_CABINET"), "линия Этапа 1 проверяется на флагах production")
    const task = await plannedTask(db, `E2E: плановая задача по линии Этапа 1 ${tag}`)
    const employee = await apiAs("employee")
    const done = await employee.patch(`/api/requests/${task.id}/status`, { headers: JSON_HEADERS, data: { status: "done" } })
    expect(done.status(), await done.text()).toBe(200)

    const next = await nextIterations(db, task)
    expect(next, "ровно одна следующая итерация").toHaveLength(1)
    expect(next[0], "исполнитель прежний, задача новая").toMatchObject({ assignedToId: ACCOUNTS.employee.id, status: "NEW", isPlanned: true, recurrence: "WEEKLY" })
    expect(Math.round((next[0].slaDeadline.getTime() - task.slaDeadline.getTime()) / DAY), "срок на неделю позже").toBe(7)
  })
})

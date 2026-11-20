import type { Prisma, PrismaClient } from "@prisma/client"
import { SAME_ORIGIN, expectJsonError } from "../fixtures/auth"
import { ACCOUNTS, IDS } from "../fixtures/data"
import { isFeatureOn } from "../fixtures/env"
import { expect, knownDefect, test } from "../fixtures/test"

/**
 * Старый маршрут статуса `PATCH /api/requests/[id]/status` (экран /admin/requests Этапа 1) и машина состояний
 * Этапа 2 (контракт платформы, раздел 7; decisions.md, 06.11, чат 3 → чат 1).
 *
 * С кабинетом сотрудника мастер завершает задание только действием `complete`: с приёмкой (ТЗ 3.2.5) и фото,
 * которые требует вид работ (ТЗ 3.2.4). Платную работу не начинают до согласования (ТЗ 3.4). Старый маршрут
 * не должен давать обойти эти проверки. С выключенным кабинетом (флаги production) маршрут работает как в Этапе 1:
 * мастер ведёт заявки в /admin/requests.
 */

const JSON_HEADERS = { ...SAME_ORIGIN, "Content-Type": "application/json" }
const DAY = 24 * 60 * 60 * 1000
/** Отказ: данные не прошли проверку, нет права или переход недопустим. 404 неверен: заявка назначена мастеру и видна ему. */
const REFUSED = [400, 403, 409, 422]

const LEGACY_ROUTE_DEFECT =
  "Старый PATCH /api/requests/[id]/status меняет статус мимо transition() и проверяет только ON_APPROVAL " +
  "(lib/requests/state-machine.ts, assertLegacyStatusAllowed). Маршрут исправляет чат 1 (decisions.md, 06.11). " +
  "Отметку снимают в том PR, после которого тест проходит."

function createTask(db: PrismaClient, data: Partial<Prisma.RequestUncheckedCreateInput> & { subject: string }) {
  return db.request.create({
    data: {
      departmentId: IDS.departmentA,
      premiseId: IDS.premiseTenantA,
      authorId: ACCOUNTS.tenantA.id,
      assignedToId: ACCOUNTS.employee.id,
      type: "GENERAL",
      priority: "MEDIUM",
      description: "Заявка теста старого маршрута статуса.",
      status: "IN_PROGRESS",
      slaDeadline: new Date(Date.now() + DAY),
      ...data,
    },
  })
}

test.describe("старый маршрут статуса и машина состояний Этапа 2", () => {
  test("мастер не завершает задание старым маршрутом без фото и приёмки (ТЗ 3.2.4, 3.2.5)", async ({ apiAs, db, tag }) => {
    test.skip(!isFeatureOn("EMPLOYEE_CABINET"), "без кабинета сотрудника действует линия Этапа 1, её проверяет тест ниже")
    knownDefect(LEGACY_ROUTE_DEFECT)
    // Вид работ требует фото до и после; фото нет, приёмки нет.
    const task = await createTask(db, {
      type: "PLUMBING",
      workTypeId: IDS.workTypePhotos,
      subject: `E2E: завершение старым маршрутом ${tag}`,
    })
    const employee = await apiAs("employee")
    const response = await employee.patch(`/api/requests/${task.id}/status`, { headers: JSON_HEADERS, data: { status: "done" } })

    const after = await db.request.findUniqueOrThrow({ where: { id: task.id }, select: { status: true, completedAt: true } })
    expect(after.status, "заявка не завершена").toBe("IN_PROGRESS")
    expect(after.completedAt, "дата выполнения не проставлена").toBeNull()
    await expectJsonError(response, REFUSED)
  })

  test("платную работу старым маршрутом не начать и не завершить до согласования (ТЗ 3.4)", async ({ apiAs, db, tag }) => {
    test.skip(!isFeatureOn("EMPLOYEE_CABINET") || !isFeatureOn("PAID_WORKS"), "нужны кабинет сотрудника и платные работы")
    knownDefect(`${LEGACY_ROUTE_DEFECT} Проверку платных работ при переходах добавляет #18 (lib/paid-works/guards.ts).`)
    const task = await createTask(db, {
      status: "ACCEPTED",
      paidWorkStatus: "PENDING",
      subject: `E2E: платная работа старым маршрутом ${tag}`,
    })
    const employee = await apiAs("employee")
    for (const status of ["in_progress", "done"]) {
      const response = await employee.patch(`/api/requests/${task.id}/status`, { headers: JSON_HEADERS, data: { status } })
      const after = await db.request.findUniqueOrThrow({ where: { id: task.id }, select: { status: true, paidWorkStatus: true } })
      expect(after, `${status}: заявка осталась принятой, согласование не тронуто`).toEqual({ status: "ACCEPTED", paidWorkStatus: "PENDING" })
      await expectJsonError(response, REFUSED)
    }
  })

  test("без кабинета сотрудника мастер, как в Этапе 1, меняет статус в /admin/requests", async ({ apiAs, db, tag }) => {
    test.skip(isFeatureOn("EMPLOYEE_CABINET"), "линия Этапа 1 проверяется на флагах production")
    const task = await createTask(db, { subject: `E2E: статус по линии Этапа 1 ${tag}` })
    const employee = await apiAs("employee")
    const response = await employee.patch(`/api/requests/${task.id}/status`, { headers: JSON_HEADERS, data: { status: "done" } })
    expect(response.status(), await response.text()).toBe(200)
    const after = await db.request.findUniqueOrThrow({ where: { id: task.id }, select: { status: true } })
    expect(after.status).toBe("DONE")
  })
})

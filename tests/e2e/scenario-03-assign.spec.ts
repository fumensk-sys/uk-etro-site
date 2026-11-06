import type { Page } from "@playwright/test"
import type { PrismaClient } from "@prisma/client"
import { ACCOUNTS, IDS } from "../fixtures/data"
import { isFeatureOn } from "../fixtures/env"
import { expect, knownDefect, test } from "../fixtures/test"

/**
 * Сценарий 3 ТЗ 5.1, начало: администратор назначает мастера на экране /admin/requests (Этап 1, ТЗ 4.3),
 * мастер получает задание в кабинете сотрудника и принимает его (ТЗ 3.2.2).
 *
 * Решение PM 06.11 (decisions.md): с кабинетом сотрудника назначение со старого экрана идёт через машину
 * состояний, `transition("assign")`: заявка «Назначена», в истории событие назначения. Без этого заявка
 * остаётся «Новой», и «Принять» в кабинете мастеру недоступно. С выключенным кабинетом (флаги production)
 * назначение работает как в Этапе 1: исполнитель сохраняется, статус не меняется.
 */

const DAY = 24 * 60 * 60 * 1000
const MASTER = `${ACCOUNTS.employee.firstName} ${ACCOUNTS.employee.lastName}`

const ASSIGN_DEFECT =
  "PATCH /api/requests/[id] с assignedToId пишет исполнителя мимо transition(): заявка остаётся NEW, события нет, " +
  "«Принять» в кабинете — 409 (app/api/requests/[id]/route.ts). Маршрут переводит на transition(\"assign\") чат 1 " +
  "отдельным PR после #15 (решение PM 06.11). Отметку снимают в том PR, после которого тест проходит."

function newRequest(db: PrismaClient, subject: string) {
  return db.request.create({
    data: {
      departmentId: IDS.departmentA,
      premiseId: IDS.premiseTenantA,
      authorId: ACCOUNTS.tenantA.id,
      type: "PLUMBING",
      priority: "MEDIUM",
      subject,
      description: "Подтекает смеситель в санузле.",
      status: "NEW",
      slaDeadline: new Date(Date.now() + DAY),
    },
  })
}

/** «Назначить / дедлайн» в таблице /admin/requests: выбрать мастера и сохранить. */
async function assignFromAdminRequests(page: Page, subject: string) {
  await page.goto("/admin/requests")
  await page.getByRole("button", { name: "Таблица" }).click()
  await page.getByPlaceholder("Поиск заявок...").fill(subject)
  const row = page.getByRole("row").filter({ hasText: subject })
  await row.getByRole("button").click()
  await page.getByRole("menuitem", { name: "Назначить / дедлайн" }).click()

  const dialog = page.getByRole("dialog", { name: "Назначение и срок исполнения" })
  await dialog.getByRole("combobox").click()
  await page.getByRole("option", { name: MASTER, exact: true }).click()
  await dialog.getByRole("button", { name: "Сохранить" }).click()
  await expect(dialog).toBeHidden()
  await expect(row).toContainText(`Исп.: ${MASTER}`)
}

test.describe("сценарий 3: назначение мастера из /admin/requests", () => {
  test.skip(({ isMobile }) => isMobile, "экран администратора проверяется на desktop-chromium")

  test("с кабинетом сотрудника задание приходит мастеру «Назначенным», и он его принимает", async ({ pageAs, db, tag }) => {
    test.skip(!isFeatureOn("EMPLOYEE_CABINET"), "без кабинета сотрудника действует линия Этапа 1, её проверяет тест ниже")
    knownDefect(ASSIGN_DEFECT)
    const created = await newRequest(db, `E2E: назначение из /admin/requests ${tag}`)
    await assignFromAdminRequests(await pageAs("admin"), created.subject)

    const assigned = await db.request.findUniqueOrThrow({ where: { id: created.id }, select: { status: true, assignedToId: true } })
    expect(assigned, "заявка назначена мастеру").toEqual({ status: "ASSIGNED", assignedToId: ACCOUNTS.employee.id })
    const event = await db.requestEvent.findFirst({
      where: { requestId: created.id, action: "assign" },
      select: { actorId: true, fromStatus: true, toStatus: true },
    })
    expect(event, "назначение записано в историю заявки").toEqual({ actorId: ACCOUNTS.admin.id, fromStatus: "NEW", toStatus: "ASSIGNED" })

    const master = await pageAs("employee")
    await master.goto(`/employee/tasks/${created.id}`)
    const card = master.getByTestId("task-card")
    await expect(card).toHaveAttribute("data-status", "ASSIGNED")
    await master.getByTestId("task-action-accept").click()
    await expect(card).toHaveAttribute("data-status", "ACCEPTED")
    const accepted = await db.request.findUniqueOrThrow({ where: { id: created.id }, select: { status: true } })
    expect(accepted.status, "мастер принял задание").toBe("ACCEPTED")
  })

  test("без кабинета сотрудника назначение из /admin/requests работает как в Этапе 1", async ({ pageAs, db, tag }) => {
    test.skip(isFeatureOn("EMPLOYEE_CABINET"), "линия Этапа 1 проверяется на флагах production")
    const created = await newRequest(db, `E2E: назначение по линии Этапа 1 ${tag}`)
    await assignFromAdminRequests(await pageAs("admin"), created.subject)

    const after = await db.request.findUniqueOrThrow({ where: { id: created.id }, select: { status: true, assignedToId: true } })
    expect(after, "исполнитель сохранён, статус прежний").toEqual({ status: "NEW", assignedToId: ACCOUNTS.employee.id })
  })
})

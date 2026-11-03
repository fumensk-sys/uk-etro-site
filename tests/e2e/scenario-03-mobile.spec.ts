import type { Prisma, PrismaClient } from "@prisma/client"
import { ACCOUNTS, IDS, TEXT } from "../fixtures/data"
import { isFeatureOn } from "../fixtures/env"
import { expect, knownDefect, test } from "../fixtures/test"

/**
 * Сценарий 3 ТЗ 5.1 «Мобильная работа» (ТЗ 3.2.2–3.2.5; кабинет сотрудника чата 3, PR #6).
 * Критерий: на телефоне сотрудник видит здание, этаж, помещение и контакт отдельно от исполнителя;
 * просмотр отличается от принятия; выполняет и завершает задание с обязательными фото и подписью
 * либо причиной её отсутствия. Тест создаёт свои задания мастеру (ACCOUNTS.employee): проекты
 * идут параллельно на одной базе. Фото с камеры и подпись пальцем — вручную на устройствах.
 */

const STUB_DEFECT =
  "Действия кабинета сотрудника отвечают 503 PLATFORM_PENDING: lib/employee/platform.ts в сборке — " +
  "заглушка, хотя transition() и recordRequestEvent() уже есть в lib/requests/state-machine.ts " +
  "(шапка заглушки: заменить реэкспортом после PR-3). Просмотр карточки тоже не записывается. Владелец: чат 3."

/** Задание мастеру в помещении 102 арендатора «Альфа»; по умолчанию назначено и не принято. */
async function assignedTask(db: PrismaClient, tag: string, data: Partial<Prisma.RequestUncheckedCreateInput> = {}) {
  const now = Date.now()
  return db.request.create({
    data: {
      departmentId: IDS.departmentA,
      premiseId: IDS.premiseTenantA,
      authorId: ACCOUNTS.tenantA.id,
      assignedToId: ACCOUNTS.employee.id,
      type: "PLUMBING",
      priority: "MEDIUM",
      subject: `E2E: задание мастеру ${tag}`,
      description: "Подтекает смеситель в санузле.",
      status: "ASSIGNED",
      createdAt: new Date(now - 60 * 60 * 1000),
      slaDeadline: new Date(now + 24 * 60 * 60 * 1000),
      ...data,
    },
  })
}

test.describe("сценарий 3: мобильная работа", () => {
  test.skip(!isFeatureOn("EMPLOYEE_CABINET"), "кабинет сотрудника выключен (флаги production): закрытость проверяет flags.spec.ts")
  test.skip(({ isMobile }) => !isMobile, "сценарий для телефона: проекты mobile-chrome и mobile-safari")

  test("карточка задания: объект и контакт отдельно от исполнителя, просмотр не меняет статус", async ({ pageAs, db, tag }) => {
    const task = await assignedTask(db, tag)
    const page = await pageAs("employee")
    await page.goto("/employee")
    await page.getByTestId("task-item").filter({ hasText: task.subject }).getByRole("link").click()

    const card = page.getByTestId("task-card")
    await expect(card.getByRole("heading", { level: 1 })).toHaveText(task.subject)
    await expect(card).toHaveAttribute("data-status", "ASSIGNED")
    await expect(card.getByRole("definition").filter({ hasText: TEXT.buildingA })).toContainText(TEXT.addressA)
    await expect(card.getByText(/^1 этаж · пом\. .*102/)).toBeVisible()
    await expect(card.getByText(ACCOUNTS.tenantA.companyName ?? "", { exact: true })).toBeVisible()
    // Контакт на объекте — арендатор-заявитель с телефоном для звонка, не исполнитель.
    await expect(card.getByRole("link", { name: ACCOUNTS.tenantA.phone })).toHaveAttribute("href", "tel:+79000000003")
    await expect(card.getByText(`${ACCOUNTS.employee.firstName} ${ACCOUNTS.employee.lastName}`)).toHaveCount(0)
    await expect(page.getByTestId("task-action-accept")).toBeVisible()

    // Просмотр — не принятие (ТЗ 3.2.2): статус прежний.
    expect((await db.request.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("ASSIGNED")
  })

  test("чужое задание не открывается (404)", async ({ pageAs, db, tag }) => {
    const foreign = await assignedTask(db, tag, { assignedToId: ACCOUNTS.deptHead.id, subject: `E2E: чужое задание ${tag}` })
    const page = await pageAs("employee")
    const response = await page.goto(`/employee/tasks/${foreign.id}`)
    expect(response?.status()).toBe(404)
    await expect(page.getByText(foreign.subject)).toHaveCount(0)
  })

  test("без обязательных фото по виду работ задание не завершить", async ({ pageAs, db, tag }) => {
    const task = await assignedTask(db, tag, { status: "IN_PROGRESS", workTypeId: IDS.workTypePhotos })
    const page = await pageAs("employee")
    await page.goto(`/employee/tasks/${task.id}`)
    const card = page.getByTestId("task-card")
    await expect(card.getByText("Обязательные фото: до начала работ и после выполнения.", { exact: false })).toBeVisible()

    await page.getByTestId("task-action-complete").click()
    const complete = page.getByRole("dialog", { name: "Завершить" })
    await complete.getByLabel("Имя принимающего").fill("Ольга")
    await complete.getByLabel("Фамилия").fill("Приёмкина")
    await complete.getByTestId("task-action-submit").click()
    await expect(page.getByRole("alert").filter({ hasText: "Чтобы завершить, нужно" })).toBeVisible()
    expect((await db.request.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("IN_PROGRESS")
  })

  test("мастер принимает, начинает, приостанавливает с причиной, возобновляет и завершает задание", async ({ pageAs, db, tag }) => {
    knownDefect(STUB_DEFECT)
    const task = await assignedTask(db, tag)
    const page = await pageAs("employee")
    await page.goto(`/employee/tasks/${task.id}`)
    const card = page.getByTestId("task-card")

    await page.getByTestId("task-action-accept").click()
    await expect(card).toHaveAttribute("data-status", "ACCEPTED")
    await page.getByTestId("task-action-start").click()
    await expect(card).toHaveAttribute("data-status", "IN_PROGRESS")

    await page.getByTestId("task-action-pause").click()
    const pause = page.getByRole("dialog", { name: "Приостановить" })
    await pause.getByLabel("Нужны материалы или запчасти").check()
    await pause.getByTestId("task-action-submit").click()
    await expect(card).toHaveAttribute("data-status", "PAUSED")
    await page.getByTestId("task-action-resume").click()
    await expect(card).toHaveAttribute("data-status", "IN_PROGRESS")

    // Приёмка без представителя на объекте: вместо подписи — причина (ТЗ 3.2.5).
    await page.getByTestId("task-action-complete").click()
    const complete = page.getByRole("dialog", { name: "Завершить" })
    await complete.getByLabel("Принимающего нет на месте").check()
    await complete.getByLabel("Причина").fill("Арендатор на выезде, ключ у охраны")
    await complete.getByTestId("task-action-submit").click()
    await expect(card).toHaveAttribute("data-status", "DONE")

    // История: просмотр и принятие — разные события (ТЗ 3.2.2), причина паузы сохранена.
    const events = await db.requestEvent.findMany({ where: { requestId: task.id }, orderBy: { createdAt: "asc" } })
    expect(events.map((event) => event.action)).toEqual(["view", "accept", "start", "pause", "resume", "complete"])
    expect(JSON.stringify(events[3].payload)).toContain("Нужны материалы или запчасти")
    expect(JSON.stringify(events[5].payload)).toContain("ABSENT")
  })
})

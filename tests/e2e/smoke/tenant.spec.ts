import { readFile } from "node:fs/promises"
import type { Page } from "@playwright/test"
import { authFile } from "../../fixtures/auth"
import { ACCOUNTS, IDS, TEXT } from "../../fixtures/data"
import { PNG_1X1 } from "../../fixtures/seed"
import { expect, expectNoHorizontalScroll, test } from "../../fixtures/test"

/**
 * Smoke Этапа 1: кабинет арендатора (ТЗ 4.5; сценарии 1 и 12).
 * Сессия арендатора «Альфа»; «Бета» — чужая компания, её данные видны быть не должны.
 */

test.use({ storageState: authFile("tenantA") })

/**
 * Выбор в выпадающем списке формы заявки. Подписи «Объект» и «Тип обращения» не связаны с полями
 * (htmlFor без id), поэтому список ищется рядом с подписью. Выбор делается явно: автоподстановка
 * единственного объекта и шаблона не удерживается (см. docs/TEST-PLAN.md, «Известные дефекты»).
 */
async function chooseOption(page: Page, label: string, option: string) {
  const combobox = page.getByText(label, { exact: true }).locator("..").getByRole("combobox")
  await combobox.click()
  await page.getByRole("option", { name: option, exact: true }).click()
  await expect(combobox).toHaveText(option)
}

test.describe("кабинет арендатора @smoke", () => {
  test("сводка показывает арендатора и действующий договор", async ({ page }) => {
    await page.goto("/dashboard")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Добро пожаловать, ${ACCOUNTS.tenantA.firstName}!`)
    await expect(page.getByText(/Договор E2E-001/).first()).toBeVisible()
    await expectNoHorizontalScroll(page)
  })

  test("документы: свой акт скачивается, чужого нет", async ({ page }) => {
    await page.goto("/dashboard/contracts")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Документы")
    await expect(page.getByText(TEXT.tenantDocA)).toBeVisible()
    await expect(page.getByText(TEXT.tenantDocB)).toHaveCount(0)

    const downloadPromise = page.waitForEvent("download")
    await page.getByRole("button", { name: "Скачать" }).first().click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/\.pdf$/i)
    const content = await readFile(await download.path())
    expect(content.subarray(0, 5).toString("latin1")).toBe("%PDF-")
  })

  test("история заявок содержит только свои заявки", async ({ page }) => {
    await page.goto("/dashboard/requests")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("История заявок")
    await expect(page.getByText(TEXT.requestA).first()).toBeVisible()
    await expect(page.getByText(TEXT.requestADone).first()).toBeVisible()
    await expect(page.getByText(TEXT.requestB)).toHaveCount(0)
    await expect(page.getByText(TEXT.requestPlanned)).toHaveCount(0)
    await expectNoHorizontalScroll(page)
  })

  test("карточка заявки: фото, комментарии и новый комментарий", async ({ page, tag }) => {
    await page.goto(`/dashboard/requests/${IDS.requestA}`)
    await expect(page.getByText(TEXT.requestA).first()).toBeVisible()
    await expect(page.getByText("Фотографии (1)")).toBeVisible()
    await expect(page.getByText("E2E: заявка принята, мастер подойдёт.")).toBeVisible()

    const comment = `E2E: комментарий арендатора ${tag}`
    await page.getByPlaceholder("Напишите комментарий...").fill(comment)
    await page.getByRole("button", { name: "Отправить" }).click()
    await expect(page.getByText(comment)).toBeVisible()
  })

  test("новая заявка с фотографией создаётся и попадает в историю", async ({ page, db, tag }) => {
    const subject = `E2E: новая заявка ${tag}`
    await page.goto("/dashboard/requests/new")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Новая заявка")

    await chooseOption(page, "Объект *", `${TEXT.buildingA} · №102`)
    await chooseOption(page, "Тип обращения *", "E2E Сантехника")
    await page.getByLabel("Тема").fill(subject)
    await page.getByLabel("Описание проблемы").fill("Шумит вентиляция в переговорной.")
    await page.getByTestId("new-request-files").setInputFiles({ name: "e2e-photo.png", mimeType: "image/png", buffer: PNG_1X1 })
    await expect(page.getByText("e2e-photo.png")).toBeVisible()
    await page.getByRole("button", { name: "Создать заявку" }).click()

    await expect(page.getByRole("heading", { name: "Заявка создана" })).toBeVisible()
    await expect(page.getByTestId("new-request-number")).toBeVisible()
    // Экран итога остаётся, пока арендатор не перейдёт сам: номер заявки нужно успеть прочитать.
    await page.getByRole("link", { name: "Все заявки" }).click()
    await expect(page).toHaveURL(/\/dashboard\/requests$/)
    await expect(page.getByText(subject).first()).toBeVisible()

    const created = await db.request.findFirst({ where: { subject }, include: { attachments: true } })
    expect(created?.authorId).toBe(ACCOUNTS.tenantA.id)
    expect(created?.premiseId).toBe(IDS.premiseTenantA)
    expect(created?.status).toBe("NEW")
    expect(created?.description).toContain("Описание проблемы: Шумит вентиляция в переговорной.")
    expect(created?.attachments, "фотография сохранена вместе с заявкой").toHaveLength(1)
  })

  test("чужая заявка и плановая задача УК не открываются", async ({ page }) => {
    for (const id of [IDS.requestB, IDS.requestPlanned]) {
      await page.goto(`/dashboard/requests/${id}`)
      await expect(page.getByText("Заявка не найдена.")).toBeVisible()
      await expect(page.getByText(TEXT.requestB)).toHaveCount(0)
      await expect(page.getByText(TEXT.requestPlanned)).toHaveCount(0)
    }
  })
})

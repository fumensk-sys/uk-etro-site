import { readFile } from "node:fs/promises"
import { authFile } from "../../fixtures/auth"
import { ACCOUNTS, IDS, TEXT } from "../../fixtures/data"
import { expect, test } from "../../fixtures/test"

/**
 * Smoke Этапа 1: кабинет администратора УК (ТЗ 4.5; сценарии 4, 7, 9, 10).
 * Только чтение и выгрузки: тесты идут параллельно на трёх устройствах и общей базе.
 */

test.use({ storageState: authFile("admin") })

test.describe("кабинет администратора @smoke", () => {
  test("сводка открывается", async ({ page }) => {
    await page.goto("/admin")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Сводка")
  })

  test("пользователи: список и карточка арендатора", async ({ page }) => {
    const tenant = ACCOUNTS.tenantA
    await page.goto("/admin/users")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Пользователи")
    const row = page.getByRole("listitem").filter({ hasText: tenant.email })
    await expect(row.getByText(`${tenant.firstName} ${tenant.lastName}`)).toBeVisible()

    await row.getByRole("link", { name: "Карточка" }).click()
    await expect(page).toHaveURL(new RegExp(`/admin/users/${tenant.id}$`))
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${tenant.firstName} ${tenant.lastName}`)
    await expect(page.getByLabel("Электронная почта", { exact: true })).toHaveValue(tenant.email)
    await expect(page.getByRole("link", { name: "← К списку" })).toBeVisible()
  })

  test("объекты: активные и архив", async ({ page }) => {
    await page.goto("/admin/properties")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Объекты")
    await expect(page.getByText(TEXT.premiseFreeTitle)).toBeVisible()
    await expect(page.getByText(TEXT.premiseArchivedTitle)).toHaveCount(0)

    await page.getByRole("tab", { name: "Архив" }).click()
    await expect(page.getByRole("tab", { name: "Архив" })).toHaveAttribute("aria-selected", "true")
    await expect(page.getByText(TEXT.premiseArchivedTitle)).toBeVisible()
  })

  test("документы арендаторов", async ({ page }) => {
    await page.goto("/admin/contracts")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Документы")
    await expect(page.getByText(TEXT.tenantDocA)).toBeVisible()
    await expect(page.getByText(TEXT.tenantDocB)).toBeVisible()
  })

  test("заявки на аренду с сайта и выгрузка CSV", async ({ page }) => {
    await page.goto("/admin/leads")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Заявки на аренду")
    await expect(page.getByText(TEXT.lead).first()).toBeVisible()

    const downloadPromise = page.waitForEvent("download")
    await page.getByRole("button", { name: "Выгрузить таблицу" }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe("leads.csv")
    expect(await readFile(await download.path(), "utf8")).toContain(TEXT.lead)
  })

  test("заявки: канбан, таблица и карточка", async ({ page }) => {
    await page.goto("/admin/requests")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Заявки")
    // На телефоне виден один статус за раз: колонки переключаются вкладками.
    const phone = (page.viewportSize()?.width ?? 1280) < 768
    for (const column of ["Новые", "В работе", "Уточнение", "Завершённые", "Отклонённые"]) {
      if (phone) await page.getByRole("tab", { name: new RegExp(`^${column}`) }).click()
      await expect(page.getByText(column, { exact: true }).first()).toBeVisible()
    }
    if (phone) await page.getByRole("tab", { name: /^Новые/ }).click()
    await expect(page.getByRole("link", { name: TEXT.requestA })).toBeVisible()
    if (phone) await page.getByRole("tab", { name: /^В работе/ }).click()
    await expect(page.getByRole("link", { name: TEXT.requestB })).toBeVisible()

    await page.getByRole("button", { name: "Таблица" }).click()
    await expect(page.getByRole("table")).toBeVisible()
    await expect(page.getByRole("table").getByText(TEXT.requestB)).toBeVisible()

    await page.goto(`/admin/requests/${IDS.requestA}`)
    await expect(page.getByText(TEXT.requestA).first()).toBeVisible()
    await expect(page.getByText("E2E: заявка принята, мастер подойдёт.")).toBeVisible()
  })

  test("отчёты по заявкам и выгрузка XLSX", async ({ page }) => {
    await page.goto("/admin/reports")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Отчёты по заявкам")
    const download = page.getByRole("button", { name: "Выгрузить таблицу" })
    await expect(download).toBeEnabled()

    const downloadPromise = page.waitForEvent("download")
    await download.click()
    const file = await downloadPromise
    expect(file.suggestedFilename()).toMatch(/\.xlsx$/)
    const content = await readFile(await file.path())
    expect(content.subarray(0, 2).toString("latin1"), "XLSX — это zip-архив").toBe("PK")
  })

  test("шаблоны заявок", async ({ page }) => {
    await page.goto("/admin/templates")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Шаблоны заявок")
    await expect(page.getByText("E2E Сантехника").first()).toBeVisible()
  })
})

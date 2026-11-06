import { authFile } from "../../fixtures/auth"
import { TEXT } from "../../fixtures/data"
import { expect, test } from "../../fixtures/test"

/**
 * Smoke Этапа 1: сотрудник (мастер) в /admin (ТЗ 4.5; сценарии 2 и 12).
 * До кабинета сотрудника (/employee, чат 3) мастер работает в /admin/requests.
 */

test.use({ storageState: authFile("employee") })

test.describe("сотрудник УК @smoke", () => {
  test("меню сотрудника без разделов администратора", async ({ page }) => {
    await page.goto("/admin")
    // Боковое меню есть в разметке на всех устройствах; на телефоне оно скрыто за кнопкой.
    const menu = page.locator("aside nav a")
    await expect(menu.filter({ hasText: "Заявки" })).toHaveCount(1)
    for (const adminOnly of ["Пользователи", "Объекты", "Документы", "Отчёты", "Шаблоны"]) {
      await expect(menu.filter({ hasText: adminOnly }), adminOnly).toHaveCount(0)
    }
  })

  test("канбан заявок доступен", async ({ page }) => {
    await page.goto("/admin/requests")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Заявки CRM")
    await expect(page.getByRole("link", { name: TEXT.requestB })).toBeVisible()
  })

  test("разделы администратора и кабинет арендатора закрыты (404)", async ({ page }) => {
    for (const path of ["/admin/users", "/admin/properties", "/admin/contracts", "/admin/reports", "/admin/templates", "/dashboard"]) {
      const response = await page.goto(path)
      expect(response?.status(), path).toBe(404)
    }
  })
})

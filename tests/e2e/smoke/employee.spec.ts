import { authFile } from "../../fixtures/auth"
import { TEXT } from "../../fixtures/data"
import { isFeatureOn } from "../../fixtures/env"
import { expect, test } from "../../fixtures/test"

/**
 * Smoke Этапа 1: сотрудник (мастер) в /admin (ТЗ 4.5; сценарии 2 и 12).
 * Без кабинета сотрудника (/employee) мастер работает в /admin/requests; с кабинетом /admin ведёт его в /employee
 * (приложение на телефоне ограничено этой областью, а «Кабинет» с прочерками мастеру не нужен).
 */

test.use({ storageState: authFile("employee") })

test.describe("сотрудник УК @smoke", () => {
  test("меню сотрудника без разделов администратора", async ({ page }) => {
    test.skip(isFeatureOn("EMPLOYEE_CABINET"), "с кабинетом сотрудника /admin ведёт в /employee (тест ниже)")
    await page.goto("/admin")
    // Боковое меню есть в разметке на всех устройствах; на телефоне оно скрыто за кнопкой.
    const menu = page.locator("aside nav a")
    await expect(menu.filter({ hasText: "Заявки" })).toHaveCount(1)
    for (const adminOnly of ["Пользователи", "Объекты", "Документы", "Отчёты", "Шаблоны"]) {
      await expect(menu.filter({ hasText: adminOnly }), adminOnly).toHaveCount(0)
    }
  })

  test("с кабинетом сотрудника /admin ведёт мастера в /employee", async ({ page }) => {
    test.skip(!isFeatureOn("EMPLOYEE_CABINET"), "без кабинета сотрудника мастер работает в /admin")
    await page.goto("/admin")
    await expect(page).toHaveURL(/\/employee$/)
    await page.goto("/admin/requests")
    await expect(page).toHaveURL(/\/employee$/)
  })

  test("канбан заявок доступен", async ({ page }) => {
    test.skip(isFeatureOn("EMPLOYEE_CABINET"), "с кабинетом сотрудника заявки мастера — в /employee")
    await page.goto("/admin/requests")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Заявки")
    // На телефоне виден один статус за раз: заявка мастера «В работе» открывается вкладкой.
    if ((page.viewportSize()?.width ?? 1280) < 768) await page.getByRole("tab", { name: /^В работе/ }).click()
    await expect(page.getByRole("link", { name: TEXT.requestB })).toBeVisible()
  })

  test("разделы администратора и кабинет арендатора закрыты (404)", async ({ page }) => {
    for (const path of ["/admin/users", "/admin/properties", "/admin/contracts", "/admin/reports", "/admin/templates", "/dashboard"]) {
      const response = await page.goto(path)
      expect(response?.status(), path).toBe(404)
    }
  })
})

import { loginViaUi } from "../../fixtures/auth"
import { ACCOUNTS, E2E_PASSWORD } from "../../fixtures/data"
import { expect, test } from "../../fixtures/test"

/**
 * Smoke Этапа 1: вход и выход (ТЗ 4.5; сценарий 12 — разграничение доступа по ролям).
 * Каждый тест входит заново через форму /login, сохранённые сессии здесь не используются.
 */

test.describe("вход в кабинет @smoke", () => {
  test("арендатор входит через форму и попадает в свой кабинет", async ({ page }) => {
    await loginViaUi(page, "tenantA")
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Добро пожаловать, ${ACCOUNTS.tenantA.firstName}!`)
  })

  test("администратор и сотрудник попадают в /admin", async ({ page, pageAs }) => {
    await loginViaUi(page, "admin")
    await expect(page).toHaveURL(/\/admin$/)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Сводка")

    const employee = await pageAs(null)
    await loginViaUi(employee, "employee")
    await expect(employee).toHaveURL(/\/admin$/)
  })

  test("неверный пароль: понятная ошибка, вход не выполнен", async ({ page }) => {
    await loginViaUi(page, "tenantA", "wrong-password")
    await expect(page.getByText("Неверный email или пароль.")).toBeVisible()
    await expect(page).toHaveURL(/\/login/)
  })

  for (const account of ["tenantBlocked", "landlord", "lead"] as const) {
    test(`роль без доступа не входит: ${ACCOUNTS[account].role}${ACCOUNTS[account].isActive ? "" : " (заблокирован)"}`, async ({ page }) => {
      test.skip(test.info().project.name !== "desktop-chromium", "права одинаковы на всех устройствах")
      await loginViaUi(page, account)
      await expect(page.getByText("Неверный email или пароль.")).toBeVisible()
      await expect(page).toHaveURL(/\/login/)
    })
  }

  test("без входа кабинет перенаправляет на /login и возвращает после входа", async ({ page, pageAs }) => {
    await page.goto("/dashboard/requests")
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Frequests$/)
    await page.getByLabel("Email").fill(ACCOUNTS.tenantB.email)
    await page.getByLabel("Пароль", { exact: true }).fill(E2E_PASSWORD)
    await page.getByRole("button", { name: "Войти" }).click()
    await expect(page).toHaveURL(/\/dashboard\/requests$/)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("История заявок")

    const anonymous = await pageAs(null)
    for (const path of ["/admin", "/admin/requests"]) {
      await anonymous.goto(path)
      await expect(anonymous).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(path)}$`))
    }
  })

  test("выход завершает только текущую сессию", async ({ page, pageAs }) => {
    await loginViaUi(page, "tenantB")
    await expect(page).toHaveURL(/\/dashboard$/)

    const viewport = page.viewportSize()
    if (viewport && viewport.width < 1024) {
      // Мобильное меню: у кнопки нет подписи (дефект доступности), ищем по иконке.
      await page.getByRole("button").filter({ has: page.locator("svg.lucide-menu") }).click()
    }
    await page.getByRole("button", { name: new RegExp(ACCOUNTS.tenantB.lastName) }).filter({ visible: true }).click()
    await page.getByRole("button", { name: "Выйти" }).click()
    await expect(page).toHaveURL(/\/login/)

    await page.goto("/dashboard")
    await expect(page, "после выхода кабинет снова требует входа").toHaveURL(/\/login\?next=%2Fdashboard$/)

    const saved = await pageAs("tenantB")
    await saved.goto("/dashboard")
    await expect(saved, "сессия из другого браузера продолжает работать").toHaveURL(/\/dashboard$/)
  })
})

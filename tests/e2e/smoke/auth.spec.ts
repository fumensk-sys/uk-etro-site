import type { Page } from "@playwright/test"
import { loginViaUi } from "../../fixtures/auth"
import { ACCOUNTS, E2E_PASSWORD, type AccountKey } from "../../fixtures/data"
import { E2E_BASE_URL, isFeatureOn } from "../../fixtures/env"
import { expect, test } from "../../fixtures/test"

/** Заполнить уже открытую форму входа (страница /login с адресом возврата). */
async function submitLogin(page: Page, account: AccountKey) {
  await page.getByLabel("Электронная почта").fill(ACCOUNTS[account].email)
  await page.getByLabel("Пароль", { exact: true }).fill(E2E_PASSWORD)
  await page.getByRole("button", { name: "Войти" }).click()
}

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
    // С кабинетом сотрудника мастер после входа всегда попадает в /employee, без него — в /admin.
    await expect(employee).toHaveURL(isFeatureOn("EMPLOYEE_CABINET") ? /\/employee$/ : /\/admin$/)
  })

  test("неверный пароль: понятная ошибка, вход не выполнен", async ({ page }) => {
    await loginViaUi(page, "tenantA", "wrong-password")
    await expect(page.getByText("Неверная электронная почта или пароль.")).toBeVisible()
    await expect(page).toHaveURL(/\/login/)
  })

  for (const account of ["tenantBlocked", "landlord", "lead"] as const) {
    test(`роль без доступа не входит: ${ACCOUNTS[account].role}${ACCOUNTS[account].isActive ? "" : " (заблокирован)"}`, async ({ page }) => {
      test.skip(test.info().project.name !== "desktop-chromium", "права одинаковы на всех устройствах")
      await loginViaUi(page, account)
      await expect(page.getByText("Неверная электронная почта или пароль.")).toBeVisible()
      await expect(page).toHaveURL(/\/login/)
    })
  }

  test("без входа кабинет и разделы УК перенаправляют на /login с адресом возврата", async ({ page }) => {
    for (const path of ["/dashboard/requests", "/admin", "/admin/requests"]) {
      await page.goto(path)
      await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(path)}$`))
    }
  })

  test("после входа открывается страница, с которой перенаправили", async ({ page }) => {
    await page.goto("/dashboard/requests")
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Frequests$/)
    await submitLogin(page, "tenantB")
    await expect(page).toHaveURL(/\/dashboard\/requests$/)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("История заявок")
  })

  test("адрес возврата не уводит на чужой сайт", async ({ page, pageAs }) => {
    // Защита от открытого перенаправления: и сейчас, и после поддержки ?next= вход остаётся на своём сайте.
    for (const [index, next] of ["https://evil.example/dashboard", "//evil.example/dashboard"].entries()) {
      const visitor = index === 0 ? page : await pageAs(null)
      await visitor.goto(`/login?next=${encodeURIComponent(next)}`)
      await submitLogin(visitor, "tenantA")
      await expect(visitor).toHaveURL(/\/dashboard$/)
      expect(new URL(visitor.url()).origin, next).toBe(new URL(E2E_BASE_URL).origin)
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
    // Кнопка «Выйти» всегда видна внизу бокового меню.
    await page.getByRole("button", { name: "Выйти" }).filter({ visible: true }).click()
    await expect(page).toHaveURL(/\/login/)

    await page.goto("/dashboard")
    await expect(page, "после выхода кабинет снова требует входа").toHaveURL(/\/login\?next=%2Fdashboard$/)

    const saved = await pageAs("tenantB")
    await saved.goto("/dashboard")
    await expect(saved, "сессия из другого браузера продолжает работать").toHaveURL(/\/dashboard$/)
  })
})

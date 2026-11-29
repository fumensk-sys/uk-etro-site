import type { SessionAccount } from "../fixtures/data"
import { flagsMode } from "../fixtures/env"
import { expect, test } from "../fixtures/test"

/**
 * Меню при флагах production (сквозная проверка «Флаги», docs/TEST-PLAN.md): пока модули Этапа 2
 * выключены, ни в одном меню нет ссылок на их разделы. Запуск: npm run test:e2e:production.
 */

const STAGE2_HREFS = [
  "/admin/departments",
  "/admin/audit",
  "/admin/work-types",
  "/admin/services",
  "/admin/inquiries",
  "/admin/paid-works",
  "/admin/notification-rules",
  "/admin/settings",
  "/admin/meters",
  "/admin/tariffs",
  "/admin/charges",
  "/admin/availability",
  "/admin/notifications",
  "/admin/mail",
  "/admin/counterparties",
  "/admin/connector",
  "/employee",
  "/services",
  "/dashboard/notifications",
  "/dashboard/meters",
]

const MENUS: Array<{ name: string; account: SessionAccount | null; path: string }> = [
  { name: "администратора", account: "admin", path: "/admin" },
  { name: "сотрудника", account: "employee", path: "/admin" },
  { name: "руководителя подразделения", account: "deptHead", path: "/admin" },
  { name: "арендатора", account: "tenantA", path: "/dashboard" },
  { name: "сайта", account: null, path: "/" },
]

test.describe("флаги production: меню без разделов Этапа 2 @smoke", () => {
  for (const menu of MENUS) {
    test(`меню ${menu.name}`, async ({ pageAs }) => {
      test.skip(flagsMode() !== "production", "проверка для E2E_FLAGS=production")
      test.skip(test.info().project.name !== "desktop-chromium", "меню одинаково на всех устройствах")
      const page = await pageAs(menu.account)
      await page.goto(menu.path)
      for (const href of STAGE2_HREFS) {
        await expect.soft(page.locator(`a[href="${href}"], a[href^="${href}/"]`), href).toHaveCount(0)
      }
    })
  }
})

import { isFeatureOn } from "../fixtures/env"
import { expect, test } from "../fixtures/test"

/**
 * Регрессионная проверка мобильного меню кабинета (sidebar.tsx) и витрины (header.tsx):
 * - сплошной непрозрачный фон на всю высоту вьюпорта (не обрезается backdrop-blur/sticky и не просвечивает);
 * - отсутствие горизонтального переполнения (scrollWidth <= clientWidth);
 * - гарантированное закрытие при выборе пункта меню и при нажатии Escape.
 */
test.describe("мобильное меню: кабинет и витрина", () => {
  test.skip(({ isMobile }) => !isMobile, "проверка мобильной шторки: проекты mobile-chrome и mobile-safari")

  test("публичное меню витрины на /properties открывается на полную высоту поверх backdrop-blur шапки и закрывается при переходе @smoke", async ({
    page,
  }) => {
    await page.goto("/properties")
    await page.evaluate(() => window.scrollTo(0, 180))
    await page.getByRole("button", { name: "Открыть меню" }).click()

    const drawer = page.getByTestId("mobile-public-drawer")
    await expect(drawer).toBeVisible()

    const metrics = await page.evaluate(() => {
      const dialog = document.querySelector<HTMLDialogElement>('dialog[data-testid="mobile-public-drawer"]')
      if (!dialog) return null
      const rect = dialog.getBoundingClientRect()
      const style = getComputedStyle(dialog)
      return {
        open: dialog.open,
        height: Math.round(rect.height),
        viewportHeight: window.innerHeight,
        bg: style.backgroundColor,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })

    expect(metrics).not.toBeNull()
    expect(metrics!.open).toBe(true)
    expect(metrics!.bg).toBe("rgb(247, 245, 239)")
    expect(metrics!.height).toBeGreaterThanOrEqual(metrics!.viewportHeight - 2)
    expect(metrics!.overflow).toBeLessThanOrEqual(0)

    await drawer.getByRole("link", { name: "Контакты" }).click()
    await expect(page).toHaveURL(/\/contacts$/)
    await expect(page.getByTestId("mobile-public-drawer")).toBeHidden()
  })

  test("меню кабинета администратора и арендатора имеет сплошной фон surface-sunken и закрывается по Escape @smoke", async ({
    pageAs,
  }) => {
    for (const [account, path] of [
      ["admin", "/admin"],
      ["tenantA", "/dashboard"],
    ] as const) {
      const page = await pageAs(account)
      await page.goto(path)
      await page.getByRole("button", { name: "Открыть меню" }).click()

      const drawer = page.getByTestId("mobile-cabinet-drawer")
      await expect(drawer).toBeVisible()

      const metrics = await page.evaluate(() => {
        const dialog = document.querySelector<HTMLDialogElement>('dialog[data-testid="mobile-cabinet-drawer"]')
        if (!dialog) return null
        const rect = dialog.getBoundingClientRect()
        const style = getComputedStyle(dialog)
        return {
          open: dialog.open,
          height: Math.round(rect.height),
          viewportHeight: window.innerHeight,
          bg: style.backgroundColor,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })

      expect(metrics).not.toBeNull()
      expect(metrics!.open).toBe(true)
      expect(metrics!.bg).toBe("rgb(241, 238, 230)")
      expect(metrics!.height).toBeGreaterThanOrEqual(metrics!.viewportHeight - 2)
      expect(metrics!.overflow).toBeLessThanOrEqual(0)

      await page.keyboard.press("Escape")
      await expect(drawer).toBeHidden()
    }
  })

  test("меню на /admin/mail/queue не просвечивает поверх очереди писем и закрывается при выборе «Заявки»", async ({
    pageAs,
  }) => {
    test.skip(!isFeatureOn("MAIL") || !isFeatureOn("HELPDESK"), "модули переписки/заявок выключены (флаги production)")

    const page = await pageAs("admin")
    await page.goto("/admin/mail/queue")
    await page.getByRole("button", { name: "Открыть меню" }).click()

    const drawer = page.getByTestId("mobile-cabinet-drawer")
    await expect(drawer).toBeVisible()

    const metrics = await page.evaluate(() => {
      const dialog = document.querySelector<HTMLDialogElement>('dialog[data-testid="mobile-cabinet-drawer"]')
      if (!dialog) return null
      const rect = dialog.getBoundingClientRect()
      const style = getComputedStyle(dialog)
      return {
        open: dialog.open,
        height: Math.round(rect.height),
        viewportHeight: window.innerHeight,
        bg: style.backgroundColor,
      }
    })
    expect(metrics!.open).toBe(true)
    expect(metrics!.bg).toBe("rgb(241, 238, 230)")
    expect(metrics!.height).toBeGreaterThanOrEqual(metrics!.viewportHeight - 2)

    await drawer.getByRole("link", { name: "Заявки", exact: true }).click()
    await expect(page).toHaveURL(/\/admin\/requests$/)
    await expect(drawer).toBeHidden()
  })
})

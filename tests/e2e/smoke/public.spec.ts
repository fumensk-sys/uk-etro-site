import { IDS, TEXT } from "../../fixtures/data"
import { expect, expectNoHorizontalScroll, test } from "../../fixtures/test"

/**
 * Smoke Этапа 1: публичный сайт (ТЗ 4.5 — регресс Этапа 1; сценарий 10 — витрина помещений).
 * Посетитель без входа: главная, каталог, карточка помещения с заявкой на аренду,
 * страницы компании, форма обратной связи, 404.
 */

test.describe("публичный сайт @smoke", () => {
  test("главная открывается и помещается в экран", async ({ page }) => {
    await page.goto("/")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Пространства, где бизнес растёт")
    await expect(page.getByRole("button", { name: "Оставить заявку" }).first()).toBeAttached()
    await expectNoHorizontalScroll(page)
  })

  test("каталог показывает опубликованные помещения без архивных", async ({ page }) => {
    await page.goto("/properties")
    await expect(page.getByText("Найдено 4 помещения")).toBeVisible()
    await expect(page.getByText(TEXT.premiseFreeTitle).first()).toBeVisible()
    await expect(page.getByText(TEXT.premiseArchivedTitle)).toHaveCount(0)
    await expectNoHorizontalScroll(page)
  })

  test("карточка помещения принимает заявку на аренду", async ({ page, db, tag }) => {
    const name = `E2E Посетитель ${tag}`
    await page.goto(`/properties/${IDS.premiseFree}`)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TEXT.premiseFreeTitle)
    await expectNoHorizontalScroll(page)

    await page.getByRole("button", { name: "Оставить заявку" }).filter({ visible: true }).first().click()
    const dialog = page.getByRole("dialog")
    await expect(dialog.getByRole("heading", { name: "Заявка на аренду" })).toBeVisible()
    await dialog.getByLabel("Имя").fill(name)
    await dialog.getByLabel("Телефон").fill("+7 900 000-00-99")
    const submit = dialog.getByRole("button", { name: "Отправить заявку" })
    await expect(submit, "без согласия на обработку данных заявка не отправляется").toBeDisabled()
    await dialog.getByRole("checkbox").check()
    await submit.click()
    await expect(dialog.getByRole("heading", { name: "Заявка отправлена" })).toBeVisible()

    const lead = await db.lead.findFirst({ where: { name } })
    expect(lead, "заявка сохранена в базе").not.toBeNull()
    expect(lead?.premiseId).toBe(IDS.premiseFree)
    expect(lead?.consent).toBe(true)
  })

  test("архивное помещение и неизвестный адрес отдают 404", async ({ page }) => {
    const archived = await page.goto(`/properties/${IDS.premiseArchived}`)
    expect(archived?.status()).toBe(404)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Такой страницы нет")

    const unknown = await page.goto("/e2e-no-such-page")
    expect(unknown?.status()).toBe(404)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Такой страницы нет")
  })

  test("страницы компании, контактов и политики", async ({ page }) => {
    const pages = [
      ["/about", "Управляем недвижимостью — и отношениями вокруг неё"],
      ["/contacts", "Контакты"],
      ["/privacy", "Политика обработки персональных данных"],
    ] as const
    for (const [path, heading] of pages) {
      const response = await page.goto(path)
      expect(response?.status(), path).toBe(200)
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading)
      await expectNoHorizontalScroll(page)
    }
  })

  test("форма обратной связи отправляет сообщение", async ({ page, tag }) => {
    await page.goto("/contacts")
    await page.getByLabel("Имя").fill(`E2E Гость ${tag}`)
    await page.getByLabel("Email").fill("guest@uketro.test")
    await page.getByLabel("Сообщение").fill(`E2E: вопрос по аренде ${tag}`)
    await page.getByRole("checkbox").check()
    await page.getByRole("button", { name: "Отправить сообщение" }).click()
    await expect(page.getByRole("heading", { name: "Сообщение отправлено" })).toBeVisible()
  })
})

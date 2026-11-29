import type { Page } from "@playwright/test"
import { IDS, TEXT } from "../fixtures/data"
import { isFeatureOn } from "../fixtures/env"
import { expect, horizontalOverflow, test } from "../fixtures/test"

/**
 * Сценарий 1 ТЗ 5.1 «Витрина и внешние услуги» (ТЗ 3.1.1–3.1.3; модуль чата 2, PR #5).
 * Критерий: с главной открываются услуги за пределами территории; внешний заявитель без аренды
 * отправляет форму; подразделение получает обращение; сохраняются контакт и история.
 * Данные сида: услуга TEXT.serviceExternal и правило маршрутизации на подразделение «Альфа»,
 * которым руководит deptHead. Договорной отдел «Бета» (contractOfficer) обращение не видит.
 */

type Contact = { name: string; phone: string; email: string; address: string }

/** Телефон, которого нет у других тестов: форма принимает 3 обращения в час на контакт. */
function uniquePhone() {
  const digits = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-7)
  return `+7 (913) ${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`
}

/** Заполнить форму заказа на открытой странице и отправить; вернуть номер обращения («№ 12»). */
async function sendInquiry(page: Page, contact: Contact, comment: string) {
  const form = page.getByTestId("inquiry-form")
  await form.getByLabel("Контактное лицо").fill(contact.name)
  await form.getByLabel("Телефон").fill(contact.phone)
  await form.getByLabel("Электронная почта").fill(contact.email)
  await form.getByLabel("Адрес объекта").fill(contact.address)
  await form.getByLabel("Описание задачи").fill(comment)
  await form.getByRole("checkbox", { name: /Согласен на обработку персональных данных/ }).check()
  const submit = form.getByTestId("inquiry-submit")
  // Кнопка оживает, когда форма получила одноразовый токен. Раньше чем через 3 с после выдачи
  // токена сервер отклоняет отправку как автоматическую (FORM_TOO_FAST, lib/inquiries/form-token.ts).
  await expect(submit).toBeEnabled()
  await page.waitForTimeout(4_000)
  await submit.click()
  const result = page.getByTestId("inquiry-result")
  await expect(result).toHaveText(/^Обращение № \d+ зарегистрировано$/)
  // Без почтового канала форма не обещает письмо, а просит сохранить номер.
  await expect(page.getByText("Сохраните номер обращения.")).toBeVisible()
  return /№ \d+/.exec((await result.textContent()) ?? "")?.[0] ?? ""
}

test.describe("сценарий 1: витрина и внешние услуги", () => {
  test.skip(
    !isFeatureOn("SERVICES") || !isFeatureOn("INQUIRIES"),
    "витрина и обращения выключены (флаги production); их закрытость проверяет flags.spec.ts",
  )

  test("внешний заявитель заказывает услугу с главной, обращение получает подразделение", async ({
    page,
    pageAs,
    apiAs,
    db,
    tag,
  }) => {
    const contact: Contact = {
      name: `Пётр Внешний ${tag}`,
      phone: uniquePhone(),
      email: `${tag}@client.test`,
      address: "Новосибирск, ул. Заказчика, 5, офис 12",
    }
    const comment = `E2E: уборка офиса после ремонта, 120 м² ${tag}`

    // С главной — к услугам за пределами территории (ТЗ 3.1.1: заметный переход).
    await page.goto("/")
    await page
      .getByRole("region", { name: "Закажите услугу" })
      .getByRole("link", { name: /Услуги за пределами территории/ })
      .click()
    await expect(page).toHaveURL(/\/services\/external$/)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Услуги за пределами территории")

    // Карточка услуги: описание, территория, цена и форма заказа без входа.
    await page.getByRole("link", { name: new RegExp(TEXT.serviceExternal) }).click()
    await expect(page).toHaveURL(new RegExp(`/services/${TEXT.serviceExternalSlug}$`))
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TEXT.serviceExternal)
    await expect(page.getByText(TEXT.serviceExternalTerritory)).toBeVisible()
    const numberLabel = await sendInquiry(page, contact, comment)
    // Сразу второе обращение того же контакта: форма сбрасывается и получает новый токен.
    await page.getByRole("button", { name: "Отправить ещё одно" }).click()
    const repeatLabel = await sendInquiry(page, contact, `E2E: повторно — мойка окон ${tag}`)

    // Обращение у подразделения по правилу маршрутизации; контакт, согласие и история сохранены.
    const inquiry = await db.lead.findFirstOrThrow({ where: { comment } })
    expect(inquiry).toMatchObject({
      source: "SERVICE",
      scope: "EXTERNAL",
      serviceOfferId: IDS.serviceExternal,
      departmentId: IDS.departmentA,
      routingRuleId: IDS.routingExternal,
      status: "NEW",
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      objectAddress: contact.address,
      consent: true,
    })
    expect(inquiry.consentAt, "время согласия").not.toBeNull()
    expect(`№ ${inquiry.number}`).toBe(numberLabel)
    // Подтверждение заявителю уходит после ответа формы. SMTP на стенде нет: в истории честное
    // «not-configured», а не «delivered» (ТЗ 3.1.3: подтверждение — при работоспособности почты).
    await expect
      .poll(async () => {
        const events = await db.leadEvent.findMany({ where: { leadId: inquiry.id }, orderBy: { createdAt: "asc" } })
        return events.map((event) => [event.type, (event.metadata as { outcome?: string } | null)?.outcome ?? null])
      })
      .toEqual([
        ["CREATED", null],
        ["ROUTED", null],
        ["CONFIRMATION", "not-configured"],
      ])

    // Руководитель подразделения «Альфа» находит обращение в кабинете и видит контакт и историю.
    const head = await pageAs("deptHead")
    await head.goto("/admin/inquiries")
    await head.getByLabel("Поиск").fill(contact.phone)
    await head.getByRole("button", { name: "Найти" }).click()
    await head.getByRole("link", { name: new RegExp(`${numberLabel} · ${TEXT.serviceExternal}`) }).click()
    await expect(head.getByRole("heading", { level: 1 })).toHaveText(`Обращение ${numberLabel}`)
    for (const value of [contact.name, contact.phone, contact.email, contact.address]) {
      await expect(head.getByText(value, { exact: true }), value).toBeVisible()
    }
    await expect(head.getByText("Обращение зарегистрировано")).toBeVisible()
    await expect(head.getByText("Направлено ответственному")).toBeVisible()

    // Договорной отдел «Бета» обращение чужого подразделения не видит (контракт платформы, раздел 4).
    const officer = await apiAs("contractOfficer")
    expect((await officer.get(`/api/inquiries/${inquiry.id}`)).status()).toBe(404)
    const { items } = (await (await officer.get(`/api/inquiries?q=${encodeURIComponent(contact.phone)}`)).json()) as {
      items: Array<{ id: string }>
    }
    expect(items.map((item) => item.id)).not.toContain(inquiry.id)

    // Повторное обращение того же контакта находится рядом с первым.
    await head.getByRole("link", { name: "← Все обращения" }).click()
    await head.getByLabel("Поиск").fill(contact.phone)
    await head.getByRole("button", { name: "Найти" }).click()
    for (const label of [numberLabel, repeatLabel]) {
      await expect(head.getByRole("link", { name: new RegExp(`${label} · `) }), label).toBeVisible()
    }
  })

  test("витрина помещается в экран телефона и в 320 px (ТЗ 2.2)", async ({ page, isMobile }) => {
    test.skip(!isMobile, "ширина проверяется на телефонах")
    const soft = expect.configure({ soft: true })
    for (const width of [null, 320]) {
      if (width) await page.setViewportSize({ width, height: 640 })
      for (const path of ["/services", "/services/external", `/services/${TEXT.serviceExternalSlug}`]) {
        await page.goto(path)
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
        await soft
          .poll(() => horizontalOverflow(page), { message: `${path} при ширине ${width ?? "устройства"}`, timeout: 5_000 })
          .toBeLessThanOrEqual(1)
      }
    }
  })
})

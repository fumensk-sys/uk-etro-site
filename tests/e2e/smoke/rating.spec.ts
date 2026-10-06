import { randomBytes } from "node:crypto"
import { hashRatingToken } from "../../../lib/request-rating"
import { ACCOUNTS, IDS } from "../../fixtures/data"
import { expect, test } from "../../fixtures/test"

/**
 * Smoke Этапа 1: оценка выполненной заявки по ссылке из письма (ТЗ 4.5; сценарий 1, шаг оценки).
 * Писем на стенде нет (SMTP выключен), поэтому тест сам создаёт завершённую заявку
 * и кладёт в базу хеш токена — так же, как это делает перевод заявки в «Завершена».
 */

test.describe("оценка заявки по токену @smoke", () => {
  test("арендатор оценивает заявку по ссылке, повторно ссылка не работает", async ({ page, db, tag }) => {
    const token = randomBytes(24).toString("base64url")
    const now = Date.now()
    const request = await db.request.create({
      data: {
        premiseId: IDS.premiseTenantA,
        authorId: ACCOUNTS.tenantA.id,
        assignedToId: ACCOUNTS.employee.id,
        type: "GENERAL",
        priority: "LOW",
        subject: `E2E: заявка для оценки ${tag}`,
        description: "Завершённая заявка для проверки оценки.",
        status: "DONE",
        createdAt: new Date(now - 26 * 60 * 60 * 1000),
        slaDeadline: new Date(now + 24 * 60 * 60 * 1000),
        completedAt: new Date(now - 60 * 60 * 1000),
        ratingTokenHash: hashRatingToken(token),
        ratingTokenExpiresAt: new Date(now + 24 * 60 * 60 * 1000),
      },
    })

    const link = `/rate-request?id=${request.id}&token=${token}`
    await page.goto(link)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Оценка заявки")
    await page.getByLabel("Оценка").selectOption("4")
    await page.getByLabel("Комментарий").fill(`E2E: быстро и аккуратно ${tag}`)
    await page.getByRole("button", { name: "Отправить" }).click()
    await expect(page.getByText("Спасибо за вашу оценку!")).toBeVisible()

    const rated = await db.request.findUniqueOrThrow({ where: { id: request.id } })
    expect(rated.rating).toBe(4)
    expect(rated.ratingComment).toBe(`E2E: быстро и аккуратно ${tag}`)
    expect(rated.ratingTokenUsedAt).not.toBeNull()
    expect(rated.ratingTokenHash, "использованный токен стирается").toBeNull()

    await page.goto(link)
    await page.getByRole("button", { name: "Отправить" }).click()
    await expect(page.getByText("Ссылка для оценки недействительна или срок её действия истёк.")).toBeVisible()
  })
})

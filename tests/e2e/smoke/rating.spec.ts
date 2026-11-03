import { randomBytes } from "node:crypto"
import type { Page } from "@playwright/test"
import type { PrismaClient } from "@prisma/client"
import { hashRatingToken } from "../../../lib/request-rating"
import { ACCOUNTS, IDS } from "../../fixtures/data"
import { expect, knownDefect, test, waitForHydration } from "../../fixtures/test"

/**
 * Smoke Этапа 1: оценка выполненной заявки по ссылке из письма (ТЗ 4.5; сценарий 1, шаг оценки).
 * Писем на стенде нет (SMTP выключен), поэтому тест сам создаёт завершённую заявку
 * и кладёт в базу хеш токена — так же, как это делает перевод заявки в «Завершена».
 */

/** Завершённая заявка арендатора «Альфа» с действующим токеном; возвращает ссылку, как в письме. */
async function doneRequestWithRatingLink(db: PrismaClient, tag: string) {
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
  return { id: request.id, link: `/rate-request?id=${request.id}&token=${token}` }
}

async function submitRating(page: Page, link: string, comment: string) {
  await page.goto(link)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Оценка заявки")
  // Форма внутри Suspense оживает отдельно от страницы.
  await waitForHydration(page.locator("form"))
  await page.getByLabel("Оценка").selectOption("4")
  await page.getByLabel("Комментарий").fill(comment)
  await page.getByRole("button", { name: "Отправить" }).click()
}

test.describe("оценка заявки по токену @smoke", () => {
  test("арендатор оценивает заявку по ссылке, повторно ссылка не работает", async ({ pageAs, db, tag }) => {
    const page = await pageAs("tenantA")
    const { id, link } = await doneRequestWithRatingLink(db, tag)
    const comment = `E2E: быстро и аккуратно ${tag}`
    await submitRating(page, link, comment)
    await expect(page.getByText("Спасибо за вашу оценку!")).toBeVisible()

    const rated = await db.request.findUniqueOrThrow({ where: { id } })
    expect(rated.rating).toBe(4)
    expect(rated.ratingComment).toBe(comment)
    expect(rated.ratingTokenUsedAt).not.toBeNull()
    expect(rated.ratingTokenHash, "использованный токен стирается").toBeNull()

    await page.goto(link)
    await page.getByRole("button", { name: "Отправить" }).click()
    await expect(page.getByText("Ссылка для оценки недействительна или срок её действия истёк.")).toBeVisible()
  })

  test("ссылка из письма работает без входа в кабинет", async ({ page, db, tag }) => {
    knownDefect(
      "Без входа оценка не отправляется: proxy пускает POST /api/requests/:id/rating только с сессией " +
        "(lib/stage1-surface.ts:150, allow(ALL_ROLES)), хотя обработчик проверяет один токен " +
        "(app/api/requests/[id]/rating/route.ts), и страница показывает код «UNAUTHORIZED». " +
        "Владельцы: чат 2 (оценка) и чат 1 (поверхность). Если решат вести на /login?next=, поправить этот тест.",
    )
    const { id, link } = await doneRequestWithRatingLink(db, tag)
    await submitRating(page, link, `E2E: оценка без входа ${tag}`)
    await expect(page.getByText("Спасибо за вашу оценку!")).toBeVisible()
    expect((await db.request.findUniqueOrThrow({ where: { id } })).rating).toBe(4)
  })
})

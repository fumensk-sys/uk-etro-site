import type { Page } from "@playwright/test"
import type { PrismaClient, RequestStatus } from "@prisma/client"
import { ACCOUNTS, IDS } from "../fixtures/data"
import { expect, test } from "../fixtures/test"

/**
 * Сценарий 2 ТЗ 5.1 «Заявка арендатора»: арендатор и администратор видят заявку в любом статусе
 * машины состояний Этапа 2 (контракт платформы, раздел 7). Регресс дефекта сборки #13: карточки
 * брали подпись статуса из словаря на пять статусов Этапа 1 и падали на остальных (исправлено
 * в f02fe9b; подписи — lib/labels.ts, группы — lib/requests/status-view.ts).
 *
 * Полный цикл сценария 2 (вложения, результат, оценка) — после PR чата 2 с полной карточкой.
 */

type StatusCase = { status: RequestStatus; label: string; closed: boolean }

const STAGE2_STATUSES: readonly StatusCase[] = [
  { status: "ASSIGNED", label: "Назначена", closed: false },
  { status: "ACCEPTED", label: "Принята исполнителем", closed: false },
  { status: "ON_APPROVAL", label: "На согласовании", closed: false },
  { status: "PAUSED", label: "Приостановлена", closed: false },
  { status: "RETURNED", label: "Возвращена на доработку", closed: false },
  { status: "CANCELLED", label: "Отменена", closed: true },
]

type CreatedRequest = StatusCase & { id: string; subject: string }

/** Заявки арендатора «Альфа» во всех статусах Этапа 2, срок уже прошёл. */
async function requestsInStage2Statuses(db: PrismaClient, tag: string): Promise<CreatedRequest[]> {
  const now = Date.now()
  const created: CreatedRequest[] = []
  for (const item of STAGE2_STATUSES) {
    const subject = `E2E: заявка «${item.label}» ${tag}`
    const request = await db.request.create({
      data: {
        premiseId: IDS.premiseTenantA,
        authorId: ACCOUNTS.tenantA.id,
        assignedToId: ACCOUNTS.employee.id,
        type: "GENERAL",
        priority: "MEDIUM",
        subject,
        description: "Заявка в статусе машины состояний Этапа 2.",
        status: item.status,
        createdAt: new Date(now - 48 * 60 * 60 * 1000),
        slaDeadline: new Date(now - 24 * 60 * 60 * 1000),
      },
    })
    created.push({ ...item, id: request.id, subject })
  }
  return created
}

/** Карточка открылась и показывает статус; у закрытой заявки нет кнопки отмены. */
async function expectCard(page: Page, request: CreatedRequest) {
  await expect(page.getByText(request.subject, { exact: true }).first(), request.status).toBeVisible()
  await expect(page.getByText(request.label, { exact: true }).first(), request.status).toBeVisible()
  if (request.closed) {
    await expect(page.getByRole("button", { name: "Отменить заявку" }), request.status).toHaveCount(0)
  }
}

test.describe("сценарий 2: заявка в статусах Этапа 2", () => {
  test("арендатор видит статус в истории заявок и в карточке", async ({ pageAs, db, tag }) => {
    const requests = await requestsInStage2Statuses(db, tag)
    const page = await pageAs("tenantA")

    await page.goto("/dashboard/requests")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("История заявок")
    for (const request of requests) {
      const row = page.getByTestId("tenant-request-row").filter({ hasText: request.subject })
      await expect(row.getByTestId("tenant-request-status"), request.status).toHaveText(request.label)
    }

    for (const request of requests) {
      await page.goto(`/dashboard/requests/${request.id}`)
      await expectCard(page, request)
    }
  })

  test("администратор открывает карточку заявки в любом статусе Этапа 2", async ({ pageAs, db, tag }) => {
    test.skip(test.info().project.name !== "desktop-chromium", "карточка администратора одна на всех устройствах")
    const requests = await requestsInStage2Statuses(db, tag)
    const page = await pageAs("admin")
    for (const request of requests) {
      await page.goto(`/admin/requests/${request.id}`)
      await expectCard(page, request)
    }
  })
})

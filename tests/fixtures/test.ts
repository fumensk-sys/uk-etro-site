import { test as base, expect, type APIRequestContext, type BrowserContext, type Locator, type Page, type TestInfo } from "@playwright/test"
import type { PrismaClient } from "@prisma/client"
import { authFile } from "./auth"
import type { SessionAccount } from "./data"
import { requireE2EDatabaseUrl } from "./env"
import { createE2EPrisma } from "./seed"

/**
 * Общие фикстуры e2e и тестов прав (владелец: чат 7 QA).
 *
 *   page    — обычная страница Playwright, но page.goto возвращается после гидратации (см. waitForHydration).
 *   db      — Prisma к базе e2e: подготовить то, что приходит письмом (токен оценки),
 *             и проверить, что действие в интерфейсе дошло до базы.
 *   pageAs  — страница под другой учётной записью (или анонимная) с устройством текущего проекта.
 *   apiAs   — HTTP-клиент под учётной записью (или анонимный) для тестов прав прямыми запросами.
 *   tag     — уникальная метка для данных, которые создаёт тест: проекты идут параллельно
 *             на одной базе, поэтому тест ищет только свои записи.
 */

type TestFixtures = {
  pageAs: (account: SessionAccount | null) => Promise<Page>
  apiAs: (account: SessionAccount | null, headers?: Record<string, string>) => Promise<APIRequestContext>
  tag: string
}

type WorkerFixtures = {
  db: PrismaClient
}

/** Параметры контекста из `use` проекта, которые нужны второму браузерному контексту. */
const CONTEXT_OPTION_KEYS = [
  "baseURL",
  "viewport",
  "userAgent",
  "deviceScaleFactor",
  "isMobile",
  "hasTouch",
  "locale",
  "timezoneId",
  "extraHTTPHeaders",
] as const

function projectContextOptions(testInfo: TestInfo) {
  const use = testInfo.project.use as Record<string, unknown>
  const options: Record<string, unknown> = {}
  for (const key of CONTEXT_OPTION_KEYS) {
    if (use[key] !== undefined) options[key] = use[key]
  }
  return options
}

/**
 * Ждать, пока React подключит обработчики (гидратация). До этого клик по кнопке теряется,
 * а введённое в управляемое поле сбрасывается; на нагруженном dev-сервере окно длится секунды.
 * Признак — служебные свойства React на DOM-узле, которые появляются при гидратации.
 */
export async function waitForHydration(target: Page | Locator) {
  const element = "goto" in target ? target.locator("body") : target
  await expect
    .poll(() => element.evaluate((node) => Object.keys(node).some((key) => key.startsWith("__reactProps$"))), {
      message: "React не подключил обработчики страницы",
      timeout: 30_000,
    })
    .toBe(true)
}

/**
 * page.goto ждёт гидратации, чтобы тесты не теряли первый клик или ввод. Только для HTML:
 * закрытые HTML-маршруты proxy.ts отдаёт русскую 404-страницу, API — JSON FEATURE_DISABLED.
 */
function hydratingGoto(page: Page) {
  const goto = page.goto.bind(page)
  page.goto = async (url, options) => {
    const response = await goto(url, options)
    if (response?.headers()["content-type"]?.includes("text/html")) await waitForHydration(page)
    return response
  }
  return page
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  page: async ({ page }, provide) => {
    await provide(hydratingGoto(page))
  },

  db: [
    async ({}, provide) => {
      const prisma = createE2EPrisma(requireE2EDatabaseUrl())
      await provide(prisma)
      await prisma.$disconnect()
    },
    { scope: "worker" },
  ],

  pageAs: async ({ browser }, provide, testInfo) => {
    const contexts: BrowserContext[] = []
    await provide(async (account) => {
      const context = await browser.newContext({
        ...projectContextOptions(testInfo),
        storageState: account ? authFile(account) : undefined,
      })
      contexts.push(context)
      return hydratingGoto(await context.newPage())
    })
    for (const context of contexts) await context.close()
  },

  apiAs: async ({ playwright }, provide, testInfo) => {
    const contexts: APIRequestContext[] = []
    await provide(async (account, headers = {}) => {
      const options = projectContextOptions(testInfo)
      const context = await playwright.request.newContext({
        baseURL: options.baseURL as string | undefined,
        extraHTTPHeaders: { ...(options.extraHTTPHeaders as Record<string, string> | undefined), ...headers },
        storageState: account ? authFile(account) : undefined,
      })
      contexts.push(context)
      return context
    })
    for (const context of contexts) await context.dispose()
  },

  tag: async ({}, provide, testInfo) => {
    const random = Math.random().toString(36).slice(2, 7)
    await provide(`${testInfo.project.name}-${random}`)
  },
})

export { expect }

/**
 * Известный дефект: тест описывает правильное поведение и пока ожидаемо падает.
 * Когда владелец исправит код, Playwright сообщит «expected to fail, but passed» —
 * тогда отметку снимают в том же PR (с упоминанием чата 7).
 */
export function knownDefect(description: string) {
  test.info().annotations.push({ type: "defect", description })
  test.fail()
}

/** Требование Этапа 2, которого ещё нет в main: тест пропускается до PR владельца. */
export function pendingStage2(description: string) {
  test.info().annotations.push({ type: "stage2", description })
  test.fixme(true, description)
}

/** На сколько пикселей страница шире экрана; 0 — горизонтальной прокрутки нет. */
export async function horizontalOverflow(page: Page) {
  return page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement
    return root.scrollWidth - root.clientWidth
  })
}

/** На странице нет горизонтальной прокрутки (ТЗ 2.2: экраны от 320 px). */
export async function expectNoHorizontalScroll(page: Page) {
  expect(await horizontalOverflow(page), "ширина страницы больше экрана").toBeLessThanOrEqual(1)
}

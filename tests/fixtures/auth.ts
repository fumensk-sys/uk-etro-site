import path from "node:path"
import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test"
import { ACCOUNTS, E2E_PASSWORD, type AccountKey, type SessionAccount } from "./data"
import { AUTH_DIR, E2E_BASE_URL } from "./env"

/** Файл сохранённой сессии учётной записи, создаётся сетап-проектом. */
export function authFile(account: SessionAccount) {
  return path.join(AUTH_DIR, `${account}.json`)
}

/** Заголовки same-origin: proxy.ts отклоняет мутации /api/* без Origin = APP_BASE_URL. */
export const SAME_ORIGIN = { Origin: E2E_BASE_URL }

export async function loginViaApi(request: APIRequestContext, account: AccountKey) {
  return request.post("/api/auth/login", {
    headers: SAME_ORIGIN,
    data: { email: ACCOUNTS[account].email, password: E2E_PASSWORD },
  })
}

/** Вход через форму /login — пользовательский путь Этапа 1. */
export async function loginViaUi(page: Page, account: AccountKey, password = E2E_PASSWORD) {
  await page.goto("/login")
  await page.getByLabel("Электронная почта").fill(ACCOUNTS[account].email)
  await page.getByLabel("Пароль", { exact: true }).fill(password)
  await page.getByRole("button", { name: "Войти" }).click()
}

/** Новый браузерный контекст с сессией учётной записи. */
export async function pageAs(browser: Browser, account: SessionAccount) {
  const context = await browser.newContext({ storageState: authFile(account), baseURL: E2E_BASE_URL })
  return context.newPage()
}

export async function expectJsonError(
  response: Awaited<ReturnType<APIRequestContext["get"]>>,
  statuses: number[],
) {
  expect(statuses, `HTTP ${response.status()} ${response.url()}`).toContain(response.status())
  const body = await response.json().catch(() => null)
  expect(body, "ожидался JSON с полем error").toEqual(expect.objectContaining({ error: expect.anything() }))
  return body as { error: unknown; feature?: string }
}

import { execFileSync } from "node:child_process"
import { mkdir } from "node:fs/promises"
import { request as playwrightRequest, test as setup, expect } from "@playwright/test"
import { authFile, loginViaApi, SAME_ORIGIN } from "./auth"
import { ACCOUNTS, IDS, SESSION_ACCOUNTS, TEXT } from "./data"
import { AUTH_DIR, clientIp, E2E_BASE_URL, E2E_SERVER, REPO_ROOT, requireE2EDatabaseUrl, USES_EXTERNAL_SERVER } from "./env"
import { createE2EPrisma, resetDatabase, resetRuntimeDirs, seedDatabase } from "./seed"

/**
 * Сетап-проект Playwright (владелец: чат 7 QA): миграции, очистка и сид базы e2e,
 * сессии учётных записей и прогрев маршрутов dev-сервера. Остальные проекты зависят от него.
 */

// Первые запросы к dev-серверу компилируют страницы, поэтому прогреваем их здесь,
// а не в тестах с короткими таймаутами.
const WARM_PUBLIC = ["/", "/properties", `/properties/${IDS.premiseFree}`, "/about", "/contacts", "/privacy", "/login"]
const WARM_TENANT = ["/dashboard", "/dashboard/requests", "/dashboard/requests/new", `/dashboard/requests/${IDS.requestA}`, "/dashboard/contracts"]
const WARM_ADMIN = [
  "/admin",
  "/admin/users",
  `/admin/users/${ACCOUNTS.tenantA.id}`,
  "/admin/properties",
  "/admin/contracts",
  "/admin/leads",
  "/admin/requests",
  `/admin/requests/${IDS.requestA}`,
  "/admin/reports",
  "/admin/templates",
  "/admin/inquiries",
  "/admin/inquiries/e2e-missing",
]
// Этап 2: витрина (сценарий 1) и кабинет сотрудника (сценарий 3). С флагами production это 404 — тоже прогрев.
const WARM_STAGE2_PUBLIC = ["/services", "/services/external", `/services/${TEXT.serviceExternalSlug}`]
const WARM_EMPLOYEE = ["/employee", "/employee/tasks/e2e-missing"]
const WARM_API: Array<["GET" | "POST", string]> = [
  ["GET", "/api/inquiries/form-token"],
  ["POST", "/api/inquiries"],
  ["GET", "/api/inquiries"],
  ["GET", "/api/inquiries/e2e-missing"],
  ["POST", "/api/employee/tasks/e2e-missing/actions"],
]

setup.describe.configure({ mode: "serial" })

setup("база e2e: миграции, очистка и сид", async () => {
  setup.setTimeout(5 * 60_000)
  const databaseUrl = requireE2EDatabaseUrl()

  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    cwd: REPO_ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "pipe",
  })

  const prisma = createE2EPrisma(databaseUrl)
  try {
    await resetDatabase(prisma)
    await resetRuntimeDirs()
    await seedDatabase(prisma)
  } finally {
    await prisma.$disconnect()
  }
})

setup("сессии учётных записей", async () => {
  await mkdir(AUTH_DIR, { recursive: true })
  for (const account of SESSION_ACCOUNTS) {
    const context = await playwrightRequest.newContext({ baseURL: E2E_BASE_URL, extraHTTPHeaders: clientIp("setup") })
    try {
      const response = await loginViaApi(context, account)
      expect(response.status(), `вход ${account}`).toBe(200)
      await context.storageState({ path: authFile(account) })
    } finally {
      await context.dispose()
    }
  }
})

setup("прогрев маршрутов dev-сервера", async () => {
  setup.skip(USES_EXTERNAL_SERVER, "внешний сервер уже собран")
  setup.skip(E2E_SERVER === "build", "production-сборка не компилирует страницы при первом запросе")
  setup.setTimeout(10 * 60_000)

  const warm = async (paths: string[], storageState?: string) => {
    const context = await playwrightRequest.newContext({
      baseURL: E2E_BASE_URL,
      storageState,
      extraHTTPHeaders: { ...SAME_ORIGIN, ...clientIp("setup") },
      timeout: 180_000,
    })
    try {
      for (const path of paths) {
        const response = await context.get(path, { maxRedirects: 0 })
        expect(response.status(), `прогрев ${path}`).toBeLessThan(500)
      }
    } finally {
      await context.dispose()
    }
  }

  await warm([...WARM_PUBLIC, ...WARM_STAGE2_PUBLIC])
  await warm(WARM_TENANT, authFile("tenantA"))
  await warm(WARM_ADMIN, authFile("admin"))
  await warm(WARM_EMPLOYEE, authFile("employee"))

  // Маршруты API, которые тесты вызывают из браузера: их первая компиляция в dev перезагружает
  // открытые страницы, поэтому пусть случится до тестов. Ответы 4xx здесь ожидаемы.
  const api = await playwrightRequest.newContext({
    baseURL: E2E_BASE_URL,
    storageState: authFile("employee"),
    extraHTTPHeaders: { ...SAME_ORIGIN, ...clientIp("setup") },
    timeout: 180_000,
  })
  try {
    for (const [method, path] of WARM_API) {
      const response = await api.fetch(path, { method, ...(method === "GET" ? {} : { data: {} }) })
      expect(response.status(), `прогрев ${method} ${path}`).toBeLessThan(500)
    }
  } finally {
    await api.dispose()
  }
})

import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test"
import { clientIp, E2E_BASE_URL, E2E_PORT, flagsMode, serverEnv, USES_EXTERNAL_SERVER } from "./tests/fixtures/env"

/**
 * Playwright для приёмочных сценариев ТЗ №2 (владелец: чат 7 QA), см. docs/TEST-PLAN.md.
 *
 *   npm run test:e2e             — все проекты: setup → api, desktop-chromium, mobile-chrome, mobile-safari
 *   npm run test:e2e:smoke       — регресс Этапа 1 (тег @smoke)
 *   npm run test:e2e:production  — флаги как в production (E2E_FLAGS=production)
 *   E2E_BROWSERS=all             — плюс Firefox и WebKit (нужен `npx playwright install`, только в CI)
 *
 * Без E2E_BASE_URL поднимается dev-сервер на 127.0.0.1:3100 (3101 для production-флагов)
 * с базой из E2E_DATABASE_URL. Тесты — только *.spec.ts: *.test.ts остаются за `npm test`.
 */

const CI = Boolean(process.env.CI)
const SPEC = /\.spec\.ts$/
const ALL_BROWSERS = process.env.E2E_BROWSERS === "all"
const databaseUrl = process.env.E2E_DATABASE_URL?.trim()

const browserProject = (name: string, use: PlaywrightTestConfig["use"]) => ({
  name,
  testDir: "./tests/e2e",
  testMatch: SPEC,
  dependencies: ["setup"],
  use: { ...use, extraHTTPHeaders: clientIp(name) },
})

export default defineConfig({
  outputDir: "test-results",
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: CI ? 2 : undefined,
  reporter: CI ? [["list"], ["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  metadata: { flags: flagsMode() },
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: E2E_BASE_URL,
    locale: "ru-RU",
    timezoneId: "Asia/Novosibirsk",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 60_000,
  },
  projects: [
    { name: "setup", testDir: "./tests/fixtures", testMatch: /global\.setup\.ts$/ },
    { name: "api", testDir: "./tests/api", testMatch: SPEC, dependencies: ["setup"], use: { extraHTTPHeaders: clientIp("api") } },
    browserProject("desktop-chromium", { ...devices["Desktop Chrome"] }),
    browserProject("mobile-chrome", { ...devices["Pixel 7"] }),
    // Safari iOS эмулируется размерами, касаниями и UA iPhone; движок WebKit — только при E2E_BROWSERS=all.
    browserProject("mobile-safari", { ...devices["iPhone 15"], ...(ALL_BROWSERS ? {} : { browserName: "chromium" as const }) }),
    ...(ALL_BROWSERS
      ? [
          browserProject("desktop-firefox", { ...devices["Desktop Firefox"] }),
          browserProject("desktop-webkit", { ...devices["Desktop Safari"] }),
        ]
      : []),
  ],
  webServer:
    USES_EXTERNAL_SERVER || !databaseUrl
      ? undefined
      : {
          command: `node node_modules/next/dist/bin/next dev --webpack -H 127.0.0.1 -p ${E2E_PORT}`,
          url: `${E2E_BASE_URL}/api/health/live`,
          reuseExistingServer: !CI,
          timeout: 180_000,
          env: serverEnv(databaseUrl),
          stdout: "ignore",
          stderr: "pipe",
        },
})

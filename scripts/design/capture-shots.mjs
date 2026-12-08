#!/usr/bin/env node
// Design Harness: full-page скриншоты маршрутов на 5 целевых режимах (4 разрешения + масштаб 125%) -> design/shots/.
// Использует уже установленный @playwright/test (chromium). Сервер НЕ запускает: нужен работающий dev/стенд.
//
//   npm run design:shots -- /services /employee
//   DESIGN_BASE_URL=http://127.0.0.1:3100 npm run design:shots -- /services
//
// Если маршрут требует входа, передайте готовое состояние сессии Playwright:
//   DESIGN_STORAGE_STATE=.e2e/employee.json npm run design:shots -- /employee
// Файлы: design/shots/<маршрут>__<метка>.png. Код выхода 1, если страница не загрузилась, есть page/console errors или scrollWidth > clientWidth.

import { mkdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const outDir = path.join(root, "design", "shots")
const baseUrl = (process.env.DESIGN_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "")
const storageState = process.env.DESIGN_STORAGE_STATE ? path.resolve(root, process.env.DESIGN_STORAGE_STATE) : undefined

// 5 режимов проверки (4 разрешения, включая 1366×768 при масштабе 125% ≈ 1093×614 CSS px)
const VIEWPORTS = [
  { label: "1920", width: 1920, height: 1080, isMobile: false, hasTouch: false },
  { label: "1366", width: 1366, height: 768, isMobile: false, hasTouch: false },
  { label: "1366-125pct", width: 1093, height: 614, isMobile: false, hasTouch: false },
  { label: "768", width: 768, height: 1024, isMobile: false, hasTouch: true },
  { label: "375", width: 375, height: 812, isMobile: true, hasTouch: true },
]

const routes = process.argv.slice(2).filter((arg) => !arg.startsWith("--"))
if (routes.length === 0) {
  console.error("Укажите маршруты: npm run design:shots -- /services /employee")
  process.exit(2)
}

const slug = (route) => route.replace(/^\/+|\/+$/g, "").replace(/[^\w\u0400-\u04ff-]+/g, "-") || "home"

mkdirSync(outDir, { recursive: true })
// DESIGN_BROWSER_CHANNEL=chrome|msedge — взять установленный браузер, если chromium Playwright не скачан.
const browser = await chromium.launch(process.env.DESIGN_BROWSER_CHANNEL ? { channel: process.env.DESIGN_BROWSER_CHANNEL } : {})
let failed = false

try {
  for (const route of routes) {
    const url = route.startsWith("http") ? route : `${baseUrl}${route.startsWith("/") ? route : `/${route}`}`
    for (const { label, width, height, isMobile, hasTouch } of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width, height },
        isMobile,
        hasTouch,
        deviceScaleFactor: 1,
        locale: "ru-RU",
        timezoneId: "Asia/Novosibirsk",
        reducedMotion: "reduce",
        ...(storageState ? { storageState } : {}),
      })
      const page = await context.newPage()
      const problems = []
      page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`))
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(`console.error: ${message.text()}`)
      })
      try {
        const response = await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 })
        if (!response || response.status() >= 400) problems.push(`HTTP ${response ? response.status() : "нет ответа"}`)
        // Reveal-on-scroll скрывает блоки до прокрутки: показываем их для full-page снимка.
        await page.addStyleTag({ content: "[data-reveal]{opacity:1!important;transform:none!important}" })
        await page.evaluate(() => document.fonts?.ready)
        const file = path.join(outDir, `${slug(route)}__${label}.png`)
        await page.screenshot({ path: file, fullPage: true })
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        console.log(`${problems.length || overflow > 0 ? "WARN" : "OK  "} ${path.relative(root, file)} (${width}×${height})${overflow > 0 ? `  горизонтальный скролл +${overflow}px` : ""}`)
        if (overflow > 0) problems.push(`горизонтальный скролл +${overflow}px`)
      } catch (error) {
        problems.push(`не удалось снять ${url}: ${error.message}`)
      } finally {
        await context.close()
      }
      for (const problem of problems) console.error(`  [${route} @${label}] ${problem}`)
      if (problems.length > 0) failed = true
    }
  }
} finally {
  await browser.close()
}

process.exit(failed ? 1 : 0)

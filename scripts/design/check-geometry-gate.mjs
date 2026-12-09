#!/usr/bin/env node
/**
 * Геометрический Playwright-гейт УК «ЭТРО» (DESIGN.md).
 *
 * Проверяет живой рендер маршрутов на 3 вьюпортах (1440×900, 1093×614 ≈ 1366@125%, 390×844):
 *  1. 0 горизонтальных переполнений страницы (scrollWidth <= clientWidth);
 *  2. 0 <text> внутри полигонов корпусов [data-building-polygon] и 0 вылетов SVG <text> за рамки;
 *  3. 0 обрезаний текста (scrollWidth > clientWidth) на карточках, заголовках, адресах, кнопках и строках корпусов;
 *  4. h1.top < 750px (заголовок виден на первом экране);
 *  5. tap-target >= 44×44px у интерактивных контролов внутри <main> (и полей ввода >= 16px на 390×844);
 *  6. 0 нарушений Prata (font-display) в <main>: строго >= 22px и weight 400;
 *  7. 0 runtime pageerror.
 *
 * Использование:
 *   node scripts/design/check-geometry-gate.mjs --base-url http://127.0.0.1:3210 --routes /properties
 *   node scripts/design/check-geometry-gate.mjs --base-url http://127.0.0.1:3210 --routes /properties --shots-dir design/shots/pr1
 */

import { mkdirSync } from "node:fs"
import path from "node:path"
import { chromium } from "@playwright/test"

const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "laptop-1366-125pct", width: 1093, height: 614 },
  { name: "mobile-390", width: 390, height: 844 },
]

function parseArgs(argv) {
  const get = (flag, fallback) => {
    const idx = argv.indexOf(flag)
    return idx !== -1 && argv[idx + 1] ? argv[idx + 1] : fallback
  }
  const baseUrl = get("--base-url", process.env.BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "")
  const routes = get("--routes", "/properties")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean)
  const shotsDir = get("--shots-dir", "")
  return { baseUrl, routes, shotsDir }
}

async function auditViewport(page, viewportName) {
  return page.evaluate((vpName) => {
    const violations = []
    const isVisible = (el) => {
      const s = getComputedStyle(el)
      if (s.display === "none" || s.visibility === "hidden" || Number.parseFloat(s.opacity) === 0) return false
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0
    }

    // 1. Горизонтальный скролл страницы
    const docEl = document.documentElement
    const hOverflow = docEl.scrollWidth - docEl.clientWidth
    if (hOverflow > 1) {
      violations.push(`горизонтальное переполнение страницы: +${hOverflow}px`)
    }

    // 2. Главный заголовок h1 должен находиться выше 750px
    const h1 = Array.from(document.querySelectorAll("h1")).find(isVisible)
    if (!h1) {
      violations.push("отсутствует видимый <h1>")
    } else {
      const h1Top = Math.round(h1.getBoundingClientRect().top)
      if (h1Top >= 750) {
        violations.push(`<h1> уехал ниже первого экрана: top=${h1Top}px (лимит < 750px)`)
      }
    }

    // 3. Проверка SVG: 0 <text> внутри полигонов корпусов + 0 вылетов любых SVG <text> за рамки
    for (const poly of document.querySelectorAll("[data-building-polygon]")) {
      const nestedTexts = poly.querySelectorAll("text")
      if (nestedTexts.length > 0) {
        violations.push(`запрещённый <text> внутри полигона корпуса SVG (${nestedTexts.length} шт.)`)
      }
    }
    for (const svg of document.querySelectorAll("svg")) {
      if (!isVisible(svg)) continue
      const svgRect = svg.getBoundingClientRect()
      for (const t of svg.querySelectorAll("text")) {
        const txt = (t.textContent || "").trim()
        if (!txt) continue
        const tr = t.getBoundingClientRect()
        let parentG = t.closest("g")
        let boxRect = null
        while (parentG && parentG !== svg) {
          const rects = Array.from(parentG.querySelectorAll(":scope > rect"))
            .map((r) => r.getBoundingClientRect())
            .filter((r) => r.width > 40 && r.height > 20)
          if (rects.length > 0) {
            rects.sort((a, b) => b.width * b.height - a.width * a.height)
            boxRect = rects[0]
            break
          }
          parentG = parentG.parentElement
        }
        const ref = boxRect || svgRect
        const overRight = Math.round(tr.right - ref.right)
        const overLeft = Math.round(ref.left - tr.left)
        const overTop = Math.round(ref.top - tr.top)
        const overBottom = Math.round(tr.bottom - ref.bottom)
        if (overRight > 1 || overLeft > 1 || overTop > 1 || overBottom > 1) {
          violations.push(
            `SVG <text> «${txt}» вылезает за контейнер (R:${overRight}, L:${overLeft}, T:${overTop}, B:${overBottom})`,
          )
        }
      }
    }

    const main = document.querySelector("main") || document.body

    // 4. Обрезание текста (scrollWidth > clientWidth) на карточках, заголовках, адресах, кнопках
    for (const el of main.querySelectorAll("h1, h2, h3, button, a, p, span, dd, dt")) {
      if (!isVisible(el)) continue
      if (el.closest("[aria-hidden='true']")) continue
      const s = getComputedStyle(el)
      // Игнорируем намеренный многострочный line-clamp для длинных описаний
      if (s.webkitLineClamp && s.webkitLineClamp !== "none") continue
      if (
        (s.overflowX === "hidden" || s.overflow === "hidden" || s.textOverflow === "ellipsis") &&
        el.scrollWidth > el.clientWidth + 2 &&
        el.clientWidth > 16
      ) {
        const txt = (el.textContent || "").trim().replace(/\s+/g, " ")
        if (txt.length > 0 && txt.length < 180) {
          violations.push(
            `обрезание текста <${el.tagName.toLowerCase()}> «${txt.slice(0, 60)}» (scrollW=${Math.round(el.scrollWidth)} > clientW=${Math.round(el.clientWidth)})`,
          )
        }
      }
    }

    // 5. Нарушения Prata (font-display) внутри <main>: строго >= 22px и weight 400
    for (const el of main.querySelectorAll("h1, h2, h3, p, span, a, button")) {
      if (!isVisible(el)) continue
      const directText = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent.trim())
        .join(" ")
        .trim()
      if (!directText) continue
      const s = getComputedStyle(el)
      if (s.fontFamily.toLowerCase().includes("prata")) {
        const fs = Number.parseFloat(s.fontSize)
        const fw = Number.parseInt(s.fontWeight, 10) || 400
        if (fs < 22 || fw > 400) {
          violations.push(`нарушение Prata: «${directText.slice(0, 40)}» (${fs}px, weight ${fw})`)
        }
      }
    }

    // 6. Tap-targets >= 44×44px для интерактивных контролов в <main> + шрифт инпутов >= 16px на 390px
    for (const el of main.querySelectorAll("button, input, select, textarea, [role='tab'], [role='button']")) {
      if (!isVisible(el)) continue
      if (el.getAttribute("role") === "slider") continue
      const r = el.getBoundingClientRect()
      const label = (
        el.getAttribute("aria-label") ||
        el.textContent ||
        el.getAttribute("placeholder") ||
        ""
      )
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 40)

      if (r.width < 44 || r.height < 44) {
        violations.push(
          `мелкий tap-target <${el.tagName.toLowerCase()}> «${label || "(без подписи)"}» (${Math.round(r.width)}×${Math.round(r.height)}px < 44×44px)`,
        )
      }

      if (
        vpName === "mobile-390" &&
        ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName) &&
        !["checkbox", "radio", "hidden"].includes(el.type)
      ) {
        const fs = Number.parseFloat(getComputedStyle(el).fontSize)
        if (fs < 16) {
          violations.push(`мелкий шрифт поля на мобильном «${label}»: ${fs}px (< 16px, риск автозума iOS)`)
        }
      }
    }

    // 7. Проверка, что ни один [data-scroll-reveal] не застрял в opacity: 0
    for (const el of document.querySelectorAll("[data-scroll-reveal]")) {
      const op = Number.parseFloat(getComputedStyle(el).opacity)
      if (op < 0.5) {
        violations.push(`элемент [data-scroll-reveal] невидим при загрузке (opacity=${op})`)
      }
    }

    return {
      hOverflow,
      h1Top: h1 ? Math.round(h1.getBoundingClientRect().top) : null,
      svgCount: document.querySelectorAll("main svg").length,
      violations,
    }
  }, viewportName)
}

async function launchBrowser() {
  const channel = process.env.DESIGN_BROWSER_CHANNEL
  if (channel) return chromium.launch({ channel })
  try {
    return await chromium.launch()
  } catch (primaryError) {
    for (const fallback of ["chrome", "msedge"]) {
      try {
        return await chromium.launch({ channel: fallback })
      } catch {
        // Пробуем следующий установленный канал браузера
      }
    }
    throw primaryError
  }
}

async function main() {
  const { baseUrl, routes, shotsDir } = parseArgs(process.argv.slice(2))
  if (shotsDir) mkdirSync(shotsDir, { recursive: true })

  const browser = await launchBrowser()
  let totalFailures = 0

  try {
    const context = await browser.newContext({ locale: "ru-RU", timezoneId: "Asia/Novosibirsk" })
    const page = await context.newPage()
    const pageErrors = []
    page.on("pageerror", (err) => pageErrors.push(String(err)))

    for (const route of routes) {
      const slug = route.replace(/^\//, "").replace(/[^a-z0-9-]+/gi, "_") || "home"
      for (const vp of VIEWPORTS) {
        pageErrors.length = 0
        await page.setViewportSize({ width: vp.width, height: vp.height })
        await page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle", timeout: 30000 })
        await page.waitForTimeout(400)

        const result = await auditViewport(page, vp.name)
        const allIssues = [...result.violations, ...pageErrors.map((e) => `pageerror: ${e}`)]

        if (shotsDir) {
          await page.screenshot({
            path: path.join(shotsDir, `${slug}__${vp.name}.png`),
            fullPage: false,
          })
          if (vp.name === "desktop-1440") {
            await page.screenshot({
              path: path.join(shotsDir, `${slug}__${vp.name}__full.png`),
              fullPage: true,
            })
          }
        }

        if (allIssues.length === 0) {
          console.log(
            `[geometry-gate] PASS ${route} @ ${vp.name} (${vp.width}×${vp.height}) — h1Top=${result.h1Top}px, hOverflow=${result.hOverflow}px`,
          )
        } else {
          totalFailures += allIssues.length
          console.error(
            `[geometry-gate] FAIL ${route} @ ${vp.name} (${vp.width}×${vp.height}) — нарушений: ${allIssues.length}`,
          )
          for (const issue of allIssues) {
            console.error(`  - ${issue}`)
          }
        }
      }
    }
  } finally {
    await browser.close()
  }

  if (totalFailures > 0) {
    console.error(`[geometry-gate] ИТОГ: FAIL (${totalFailures} нарушений)`)
    process.exit(1)
  }
  console.log("[geometry-gate] ИТОГ: PASS (0 геометрических нарушений)")
}

main().catch((err) => {
  console.error("[geometry-gate] ERROR:", err)
  process.exit(1)
})

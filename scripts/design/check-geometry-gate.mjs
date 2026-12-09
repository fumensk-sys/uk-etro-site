#!/usr/bin/env node
/**
 * Геометрический Playwright-гейт УК «ЭТРО» (DESIGN.md + PR 2).
 *
 * Проверяет живой рендер маршрутов на целевых вьюпортах (1440×900, 1093×614 ≈ 1366@125%, 390×844):
 *  1. 0 горизонтальных переполнений страницы (scrollWidth <= clientWidth);
 *  2. 0 <text> внутри полигонов корпусов [data-building-polygon] и 0 вылетов SVG <text> за рамки;
 *  3. 0 обрезаний текста (scrollWidth > clientWidth) на карточках, заголовках, адресах, кнопках;
 *  4. h1.top < 750px (и строго < 320px на карточке объекта /properties/[id] при ширине ≥ 1024px);
 *  5. tap-target >= 44×44px у интерактивных контролов внутри <main> (и поля >= 16px на 390×844);
 *  6. 0 нарушений Prata (font-display) в <main>: строго >= 22px и weight 400;
 *  7. 0 пересечений хитбоксов [data-masterplan-pin] на общем плане (1440 / 1093 / 390);
 *  8. 0 px сдвига [data-masterplan-viewport] по вертикали при выборе корпуса на /properties;
 *  9. На главной (/): h1, главный CTA, телефон (≥ 1024px) и кнопка подбора выше сгиба (1440 и 1093);
 * 10. На /properties при 1440×900: минимум 2 карточки с ценами начинаются выше сгиба;
 * 11. 0 runtime pageerror и 0 застрявших [data-scroll-reveal] в opacity: 0.
 *
 * Использование:
 *   node scripts/design/check-geometry-gate.mjs --base-url http://127.0.0.1:3210 --routes /,/properties
 *   node scripts/design/check-geometry-gate.mjs --base-url http://127.0.0.1:3210 --routes /,/properties --shots-dir design/shots/pr2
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

async function auditViewport(page, route, viewportName) {
  return page.evaluate(
    ({ currentRoute, vpName }) => {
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

      // 2. Главный заголовок h1
      const h1 = Array.from(document.querySelectorAll("h1")).find(isVisible)
      const isPropertyDetail = /^\/properties\/[^/?#]+/.test(currentRoute)
      if (!h1) {
        violations.push("отсутствует видимый <h1>")
      } else {
        const h1Top = Math.round(h1.getBoundingClientRect().top)
        const limit = isPropertyDetail && vpName !== "mobile-390" ? 320 : 750
        if (h1Top >= limit) {
          violations.push(`<h1> уехал ниже лимита: top=${h1Top}px (лимит < ${limit}px)`)
        }
      }

      // 3. Проверка SVG: 0 <text> внутри полигонов корпусов + 0 вылетов SVG <text>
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

      // 4. Обрезание текста на карточках, заголовках, адресах, кнопках (кроме намеренного truncate)
      for (const el of main.querySelectorAll("h1, h2, h3, button, a, p, span, dd, dt")) {
        if (!isVisible(el)) continue
        if (el.closest("[aria-hidden='true']")) continue
        const s = getComputedStyle(el)
        if (s.webkitLineClamp && s.webkitLineClamp !== "none") continue
        // Намеренные однострочные списки (например, заголовки внутри узкой ленты scroll-snap) пропускаем только при text-overflow: ellipsis внутри [data-snap-site]
        if (el.closest("[data-snap-site]") && s.textOverflow === "ellipsis") continue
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

      // 5. Нарушения Prata (font-display): строго >= 22px и weight 400 (проверяем и header, и main)
      for (const el of document.querySelectorAll("header a, header span, main h1, main h2, main h3, main p, main span, main a, main button")) {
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
        // Для кастомного чекбокса (Radix button[role="checkbox"]) замеряем реальную кликабельную зону-обёртку
        const hitEl =
          el.getAttribute("role") === "checkbox"
            ? el.closest("[data-checkbox-hit], label") || el
            : el
        const r = hitEl.getBoundingClientRect()
        const label = (
          el.getAttribute("aria-label") ||
          el.textContent ||
          el.getAttribute("placeholder") ||
          ""
        )
          .trim()
          .replace(/\s+/g, " ")
          .slice(0, 40)

        if (r.width < 43.5 || r.height < 43.5) {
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

      // 7. Проверка 0 пересечений хитбоксов пинов на общем плане 3D-генплана
      const pins = Array.from(document.querySelectorAll("[data-masterplan-pin]")).filter(isVisible)
      for (let i = 0; i < pins.length; i += 1) {
        const a = pins[i].getBoundingClientRect()
        const aKey = pins[i].getAttribute("data-masterplan-pin")
        for (let j = i + 1; j < pins.length; j += 1) {
          const b = pins[j].getBoundingClientRect()
          const bKey = pins[j].getAttribute("data-masterplan-pin")
          const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left)
          const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
          if (overlapX > 2 && overlapY > 2) {
            violations.push(
              `пересечение хитбоксов пинов «${aKey}» и «${bKey}» (${Math.round(overlapX)}×${Math.round(overlapY)}px)`,
            )
          }
        }
      }

      // 7б. Проверка, что HTML-подписи магистралей и парка не обрезаются краями вьюпорта 3D-макета
      for (const vpEl of document.querySelectorAll("[data-masterplan-viewport]")) {
        if (!isVisible(vpEl)) continue
        const vr = vpEl.getBoundingClientRect()
        for (const lm of vpEl.querySelectorAll("[data-masterplan-landmark]")) {
          if (!isVisible(lm)) continue
          const lr = lm.getBoundingClientRect()
          const id = lm.getAttribute("data-masterplan-landmark") || ""
          const txt = (lm.textContent || "").trim()
          const overL = Math.round(vr.left - lr.left)
          const overR = Math.round(lr.right - vr.right)
          const overT = Math.round(vr.top - lr.top)
          const overB = Math.round(lr.bottom - vr.bottom)
          if (overL > 1 || overR > 1 || overT > 1 || overB > 1) {
            violations.push(
              `подпись 3D-макета «${txt || id}» обрезана краем вьюпорта (L:${overL}, R:${overR}, T:${overT}, B:${overB})`,
            )
          }
        }
      }

      // 8. Проверки первого экрана главной (/) на 1440×900 и 1093×614
      if (currentRoute === "/" && vpName !== "mobile-390") {
        const vh = window.innerHeight
        const checks = [
          ["главный CTA", document.querySelector("[data-testid='home-hero-cta']")],
          ["телефон в шапке", document.querySelector("[data-testid='header-phone']")],
          ["кнопка быстрого подбора", document.querySelector("[data-testid='home-quick-finder-submit']")],
        ]
        for (const [name, el] of checks) {
          if (!el || !isVisible(el)) {
            violations.push(`на главной не виден элемент «${name}»`)
          } else {
            const bottom = Math.round(el.getBoundingClientRect().bottom)
            if (bottom > vh + 2) {
              violations.push(`элемент «${name}» на главной ушёл ниже сгиба (bottom=${bottom}px > ${vh}px)`)
            }
          }
        }
      }

      // 9. На /properties при 1440×900 минимум 2 карточки видны на первом экране
      if (currentRoute === "/properties" && vpName === "desktop-1440") {
        const cards = Array.from(document.querySelectorAll(".property-card-host")).filter(isVisible)
        if (cards.length >= 2) {
          const aboveFold = cards.filter((c) => c.getBoundingClientRect().top < window.innerHeight - 120)
          if (aboveFold.length < 2) {
            violations.push(
              `на /properties @ 1440×900 выше сгиба видно ${aboveFold.length} карточек (требуется >= 2)`,
            )
          }
        }
      }

      // 10. Проверка, что ни один [data-scroll-reveal] не застрял в opacity: 0
      for (const el of document.querySelectorAll("[data-scroll-reveal]")) {
        const op = Number.parseFloat(getComputedStyle(el).opacity)
        if (op < 0.5) {
          violations.push(`элемент [data-scroll-reveal] невидим при загрузке (opacity=${op})`)
        }
      }

      return {
        hOverflow,
        h1Top: h1 ? Math.round(h1.getBoundingClientRect().top) : null,
        pinCount: pins.length,
        violations,
      }
    },
    { currentRoute: route, vpName: viewportName },
  )
}

/**
 * Проверяет, что выбор корпуса на /properties:
 * - не сдвигает верхнюю границу 3D-макета [data-masterplan-viewport] (0 px CLS);
 * - активирует масштабирование камеры (data-camera-zoom растёт).
 */
async function auditMasterplanCameraShift(page) {
  const issues = []
  const viewport = page.locator("[data-masterplan-viewport]").first()
  const firstRow = page.locator("[data-testid^='building-row-']").first()
  if ((await viewport.count()) === 0 || (await firstRow.count()) === 0) {
    return issues
  }

  const beforeBox = await viewport.boundingBox()
  const beforeZoom = Number.parseFloat((await viewport.getAttribute("data-camera-zoom")) ?? "1")
  await firstRow.click()
  await page.waitForTimeout(750)
  const afterBox = await viewport.boundingBox()
  const afterZoom = Number.parseFloat((await viewport.getAttribute("data-camera-zoom")) ?? "1")

  if (beforeBox && afterBox) {
    const deltaTop = Math.abs(Math.round(afterBox.y - beforeBox.y))
    if (deltaTop > 1) {
      issues.push(`сдвиг верха 3D-генплана при выборе корпуса: ${deltaTop}px (требуется 0px)`)
    }
  }
  if (afterZoom <= beforeZoom + 0.05) {
    issues.push(`3D-камера не приблизилась к выбранному корпусу (zoom ${beforeZoom} → ${afterZoom})`)
  }

  // Возврат на общий план через кнопку «Весь квартал»
  const reset = page.getByTestId("building-scheme-reset")
  if (await reset.isVisible()) {
    await reset.click()
    await page.waitForTimeout(600)
  }
  return issues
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
        await page.waitForTimeout(450)

        const result = await auditViewport(page, route, vp.name)
        const cameraIssues =
          route === "/properties" && vp.name === "desktop-1440"
            ? await auditMasterplanCameraShift(page)
            : []
        const allIssues = [
          ...result.violations,
          ...cameraIssues,
          ...pageErrors.map((e) => `pageerror: ${e}`),
        ]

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
            `[geometry-gate] PASS ${route} @ ${vp.name} (${vp.width}×${vp.height}) — h1Top=${result.h1Top}px, hOverflow=${result.hOverflow}px, pins=${result.pinCount}`,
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

import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { setTimeout as delay } from "node:timers/promises"

const ROOT = process.cwd()
const OUTPUT_DIR = path.join(ROOT, "обзор")
const HTML_PATH = path.join(OUTPUT_DIR, "overview-auth.html")
const MHTML_PATH = path.join(OUTPUT_DIR, "uk-etro-site-overview-auth.mhtml")
const SCREENSHOTS_DIR = path.join(OUTPUT_DIR, "screenshots-auth")
const CHROME_EXE = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
const BASE_URL = "http://localhost:3000"

const pages = [
  { url: "/overview-export?role=tenant&next=/dashboard", title: "Кабинет арендатора" },
  { url: "/overview-export?role=tenant&next=/dashboard/requests", title: "Заявки арендатора" },
  { url: "/overview-export?role=tenant&next=/dashboard/contracts", title: "Договоры и документы" },
  { url: "/overview-export?role=admin&next=/admin", title: "Панель администратора" },
  { url: "/overview-export?role=admin&next=/admin/properties", title: "Объекты администратора" },
  { url: "/overview-export?role=admin&next=/admin/contracts", title: "Договоры администратора" },
  { url: "/overview-export?role=admin&next=/admin/users", title: "Пользователи" },
  { url: "/overview-export?role=admin&next=/admin/leads", title: "Лиды" },
  { url: "/overview-export?role=landlord&next=/landlord", title: "Кабинет арендодателя" },
  { url: "/overview-export?role=landlord&next=/landlord/properties", title: "Объекты арендодателя" },
  { url: "/overview-export?role=landlord&next=/landlord/requests", title: "Заявки арендодателя" },
]

async function ensureDir(dir) {
  await mkdir(dir, { recursive: true })
}

function capturePage(route, outputPath) {
  const args = [
    "--headless",
    "--disable-gpu",
    "--disable-breakpad",
    "--disable-crash-reporter",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1440,2400",
    "--virtual-time-budget=7000",
    `--screenshot=${outputPath}`,
    `${BASE_URL}${route}`,
  ]

  const result = spawnSync(CHROME_EXE, args, {
    stdio: "pipe",
    windowsHide: true,
    timeout: 120000,
  })

  if (result.status !== 0) {
    const stderr = result.stderr?.toString("utf8") || result.stdout?.toString("utf8") || ""
    throw new Error(`Не удалось снять скриншот ${route}: ${stderr || `код ${result.status}`}`)
  }
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

function buildOverviewHtml(items) {
  const cards = items
    .map(
      (item) => `
        <section class="card">
          <div class="card-head">
            <div>
              <h2>${escapeHtml(item.title)}</h2>
              <p>${escapeHtml(item.url)}</p>
            </div>
          </div>
          <img src="data:image/png;base64,${item.base64}" alt="${escapeHtml(item.title)}" />
        </section>
      `
    )
    .join("\n")

  return `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>ETRO - обзор кабинетов</title>
    <style>
      :root { color-scheme: light; }
      body {
        margin: 0;
        font-family: Inter, system-ui, -apple-system, sans-serif;
        background: #f8fafc;
        color: #0f172a;
      }
      .wrap { max-width: 1440px; margin: 0 auto; padding: 32px; }
      .hero {
        background: linear-gradient(135deg, #ffffff 0%, #f1f5f9 100%);
        border: 1px solid #e2e8f0;
        border-radius: 24px;
        padding: 32px;
        margin-bottom: 24px;
        box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
      }
      .hero h1 { margin: 0 0 8px; font-size: 36px; line-height: 1.1; }
      .hero p { margin: 0; color: #475569; font-size: 16px; line-height: 1.6; }
      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(420px, 1fr));
        gap: 24px;
      }
      .card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 20px;
        overflow: hidden;
        box-shadow: 0 6px 20px rgba(15, 23, 42, 0.06);
      }
      .card-head {
        padding: 18px 20px 12px;
        border-bottom: 1px solid #e2e8f0;
      }
      .card-head h2 { margin: 0; font-size: 20px; }
      .card-head p { margin: 4px 0 0; color: #64748b; font-size: 13px; }
      img { display: block; width: 100%; height: auto; }
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="hero">
        <h1>ETRO: обзор кабинетов</h1>
        <p>Подборка экранов после авторизации: кабинет арендатора, арендодателя и администратора.</p>
      </div>
      <div class="grid">
        ${cards}
      </div>
    </div>
  </body>
</html>`
}

async function main() {
  await ensureDir(OUTPUT_DIR)
  await ensureDir(SCREENSHOTS_DIR)

  const items = []

  for (const page of pages) {
    const safeName = page.url.replaceAll("/", "_").replaceAll("?", "_").replaceAll("&", "_").replaceAll("=", "-")
    const screenshotPath = path.join(SCREENSHOTS_DIR, `${safeName}.png`)
    capturePage(page.url, screenshotPath)
    const base64 = (await readFile(screenshotPath)).toString("base64")
    items.push({
      title: page.title,
      url: `${BASE_URL}${page.url}`,
      base64,
    })
    await delay(700)
  }

  const html = buildOverviewHtml(items)
  await writeFile(HTML_PATH, html, "utf8")

  const htmlBase64 = Buffer.from(html, "utf8").toString("base64")
  const boundary = `----=_NextPart_${Date.now().toString(16)}`
  const mhtml = [
    "From: <Saved by Codex>",
    "Subject: ETRO cabinet overview",
    "Date: " + new Date().toUTCString(),
    "MIME-Version: 1.0",
    `Content-Type: multipart/related; boundary="${boundary}"; type="text/html"`,
    "",
    `--${boundary}`,
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "Content-Location: file:///overview-auth.html",
    "",
    htmlBase64,
    "",
    `--${boundary}--`,
    "",
  ].join("\r\n")

  await writeFile(MHTML_PATH, mhtml, "utf8")
  console.log(`MHTML saved to: ${MHTML_PATH}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

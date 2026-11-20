import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"

/**
 * Окружение e2e (владелец: чат 7 QA). Читается конфигом Playwright, сидом и тестами.
 *
 * E2E_DATABASE_URL — отдельная одноразовая база PostgreSQL. Сид очищает её целиком,
 *   поэтому имя базы обязано содержать e2e или test (защита от чужой базы).
 * E2E_FLAGS       — stage2 (по умолчанию) или production, см. featureFlags().
 * E2E_SERVER      — dev (по умолчанию, `next dev`) или build: production-сборка standalone,
 *   как на сервере (scripts/e2e-standalone.mjs). Страницы не компилируются во время тестов.
 * E2E_PORT        — порт сервера: dev — 3100 для stage2 и 3101 для production, build — 3110 и 3111,
 *   чтобы повторно использованный сервер не оказался запущен в другом режиме.
 * E2E_BASE_URL    — уже запущенный сервер; тогда Playwright свой сервер не поднимает.
 */

export class E2EConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "E2EConfigError"
  }
}

export const REPO_ROOT = path.resolve(__dirname, "..", "..")
export const E2E_DIR = path.join(REPO_ROOT, ".e2e")
export const AUTH_DIR = path.join(E2E_DIR, "auth")

export type ServerMode = "dev" | "build"

export function serverMode(env: NodeJS.ProcessEnv = process.env): ServerMode {
  const value = env.E2E_SERVER?.trim() || "dev"
  if (value !== "dev" && value !== "build") {
    throw new E2EConfigError(`E2E_SERVER=${value}: допустимы dev или build`)
  }
  return value
}

export const E2E_SERVER = serverMode()
const DEFAULT_PORT = E2E_SERVER === "build" ? 3110 : 3100
export const E2E_PORT = Number(process.env.E2E_PORT || DEFAULT_PORT + (process.env.E2E_FLAGS === "production" ? 1 : 0))
// Сборка ставит cookie сессии с Secure, как в production. По http такие cookie браузеры и запросы
// Playwright отправляют только на localhost, поэтому стенд сборки открывается по localhost.
const E2E_HOST = E2E_SERVER === "build" ? "localhost" : "127.0.0.1"
export const E2E_BASE_URL = (process.env.E2E_BASE_URL || `http://${E2E_HOST}:${E2E_PORT}`).replace(/\/+$/, "")
export const USES_EXTERNAL_SERVER = Boolean(process.env.E2E_BASE_URL)

export const RUNTIME_DIRS = {
  uploads: path.join(E2E_DIR, "uploads"),
  feedback: path.join(E2E_DIR, "feedback"),
  cache: path.join(E2E_DIR, "cache"),
  catalogAssets: path.join(E2E_DIR, "catalog-assets"),
}

/**
 * Адрес клиента для X-Real-IP (сервер e2e доверяет прокси, как production за Nginx).
 * Адреса из TEST-NET-1 (RFC 5737): у каждого проекта свой, поэтому лимиты входа
 * (20 попыток за 15 минут на адрес) не делятся между проектами одного прогона.
 */
export const CLIENT_IPS: Record<string, string> = {
  setup: "192.0.2.10",
  api: "192.0.2.20",
  "desktop-chromium": "192.0.2.31",
  "mobile-chrome": "192.0.2.32",
  "mobile-safari": "192.0.2.33",
  "desktop-firefox": "192.0.2.34",
  "desktop-webkit": "192.0.2.35",
}

export function clientIp(project: string) {
  const ip = CLIENT_IPS[project]
  if (!ip) throw new E2EConfigError(`Нет адреса клиента для проекта ${project}`)
  return { "X-Real-IP": ip }
}

const TEST_DATABASE_NAME = /(^|[_-])(e2e|test)([_-]|$)/i

export function databaseNameOf(url: string) {
  return decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ""))
}

export function requireE2EDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.E2E_DATABASE_URL?.trim()
  if (!url) {
    throw new E2EConfigError(
      "E2E_DATABASE_URL не задан. Поднимите тестовую базу: " +
        "`bash tests/fixtures/e2e-postgres.sh start` и выполните " +
        "`export E2E_DATABASE_URL=$(bash tests/fixtures/e2e-postgres.sh url)`.",
    )
  }
  if (!/^postgres(ql)?:\/\//.test(url)) {
    throw new E2EConfigError("E2E_DATABASE_URL должен начинаться с postgresql://")
  }
  const name = databaseNameOf(url)
  if (!TEST_DATABASE_NAME.test(name)) {
    throw new E2EConfigError(
      `Отказ: база «${name}» не похожа на тестовую. Сид e2e очищает базу целиком, ` +
        "поэтому имя должно содержать e2e или test (например uketro_e2e).",
    )
  }
  if (env.NODE_ENV === "production") {
    throw new E2EConfigError("Сид e2e не запускается при NODE_ENV=production.")
  }
  return url
}

/**
 * Режим флагов стенда (E2E_FLAGS):
 *   stage2     — по умолчанию: флаги production плюс все модули Этапа 2 включены;
 *   production — ровно как в .env.example: выключенные модули должны отдавать 404 и не попадать в меню.
 */
export type FlagsMode = "stage2" | "production"

export function flagsMode(env: NodeJS.ProcessEnv = process.env): FlagsMode {
  const value = env.E2E_FLAGS?.trim() || "stage2"
  if (value !== "stage2" && value !== "production") {
    throw new E2EConfigError(`E2E_FLAGS=${value}: допустимы stage2 или production`)
  }
  return value
}

/** Заглушки Этапа 1, которых нет в ТЗ Этапа 2: остаются выключенными и в режиме stage2. */
const OUT_OF_SCOPE_FLAGS = new Set([
  "UKETRO_FEATURE_LANDLORD",
  "UKETRO_FEATURE_ONE_C",
  "UKETRO_FEATURE_SBIS",
  "UKETRO_FEATURE_WEBHOOKS",
  "UKETRO_FEATURE_DRAG_AND_DROP",
  "UKETRO_FEATURE_COMPLEX_EMAIL_TEMPLATES",
  "UKETRO_FEATURE_TENANT_NOTIFICATIONS",
  "UKETRO_FEATURE_TENANT_SETTINGS",
  "UKETRO_FEATURE_ADMIN_SETTINGS",
])

const FLAG_NAME = /UKETRO_FEATURE_[A-Z0-9_]+/g

/** Все флаги, объявленные в lib/capabilities.ts (новые флаги модулей подхватываются сами). */
export function declaredFlags(): string[] {
  const source = readFileSync(path.join(REPO_ROOT, "lib", "capabilities.ts"), "utf8")
  return [...new Set(source.match(FLAG_NAME) ?? [])].sort()
}

/** Значения флагов production — из .env.example, как требует бриф QA. Чего там нет, то выключено. */
export function productionFlags(): Record<string, string> {
  const flags: Record<string, string> = {}
  const example = readFileSync(path.join(REPO_ROOT, ".env.example"), "utf8")
  for (const line of example.split(/\r?\n/)) {
    const match = /^\s*(UKETRO_FEATURE_[A-Z0-9_]+)\s*=\s*"?(true|false)"?\s*$/.exec(line)
    if (match) flags[match[1]] = match[2]
  }
  return flags
}

export function featureFlags(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const mode = flagsMode(env)
  const production = productionFlags()
  const flags: Record<string, string> = {}
  for (const name of new Set([...declaredFlags(), ...Object.keys(production)])) {
    const productionValue = production[name] ?? "false"
    flags[name] = mode === "production" || OUT_OF_SCOPE_FLAGS.has(name) ? productionValue : "true"
  }
  // Точечное переопределение для отладки: UKETRO_FEATURE_X=false npx playwright test …
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith("UKETRO_FEATURE_") && value !== undefined) flags[key] = value
  }
  return flags
}

/** Включён ли флаг на стенде: `isFeatureOn("METERS")` или полное имя переменной. */
export function isFeatureOn(name: string, env: NodeJS.ProcessEnv = process.env) {
  const key = name.startsWith("UKETRO_FEATURE_") ? name : `UKETRO_FEATURE_${name}`
  return featureFlags(env)[key] === "true"
}

/** Открытый тестовый токен коннектора писем, не секрет: production-сборка с модулем ingest не стартует без его хеша. */
export const E2E_INGEST_TOKEN = "e2e-ingest-token-not-secret"
export const E2E_CONNECTOR_HMAC_SECRET = "65326568616d632d6b65792d6e6f742d7365637265742d3332627974657321212121"

/** Переменные окружения сервера (dev или сборки), который Playwright поднимает для тестов. */
export function serverEnv(databaseUrl: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return {
    DATABASE_URL: databaseUrl,
    APP_BASE_URL: E2E_BASE_URL,
    HOSTNAME: "127.0.0.1",
    PORT: String(E2E_PORT),
    RELEASE_ID: "e2e-local",
    // Как в production за Nginx: адрес клиента берётся из X-Real-IP. Тесты задают свой адрес
    // на проект (см. playwright.config.ts), чтобы лимиты входа не делились между прогонами.
    UKETRO_TRUST_PROXY: "true",
    UPLOAD_DIR: RUNTIME_DIRS.uploads,
    FEEDBACK_DIR: RUNTIME_DIRS.feedback,
    CACHE_DIR: RUNTIME_DIRS.cache,
    CATALOG_ASSET_DIR: RUNTIME_DIRS.catalogAssets,
    // Пустые значения не дают Next подхватить SMTP из локального .env: тесты писем не шлют.
    SMTP_HOST: "",
    SMTP_FROM: "",
    INGEST_TOKEN_SHA256: createHash("sha256").update(E2E_INGEST_TOKEN).digest("hex"),
    // Подпись запросов LAN-шлюза (lib/api/machine-auth.ts): одноразовый ключ стенда, не секрет.
    CONNECTOR_HMAC_KEYS: `e2e-gw:${E2E_CONNECTOR_HMAC_SECRET}`,
    NEXT_TELEMETRY_DISABLED: "1",
    ...featureFlags(env),
  }
}

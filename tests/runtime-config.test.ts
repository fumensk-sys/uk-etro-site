import assert from "node:assert/strict"
import test from "node:test"
import { RuntimeConfigError, validateRuntimeConfig } from "../lib/runtime-config.mjs"

const valid = {
  NODE_ENV: "production" as const,
  DATABASE_URL: "postgresql://etro_app:x@127.0.0.1:5432/uk_etro?schema=public",
  APP_BASE_URL: "https://uketro.ru",
  UPLOAD_DIR: "/var/lib/uketro/uploads",
  FEEDBACK_DIR: "/var/lib/uketro/data/feedback",
  CACHE_DIR: "/var/cache/uketro",
  CATALOG_ASSET_DIR: "/var/lib/uketro/catalog-assets/20260824",
  HOSTNAME: "127.0.0.1",
  PORT: "3001",
  RELEASE_ID: "uketro-stage1-20260824",
  UKETRO_TRUST_PROXY: "true",
  UKETRO_FEATURE_DOCUMENTS: "false",
}

test("production refuses non-PostgreSQL DATABASE_URL", () => {
  assert.throws(
    () => validateRuntimeConfig({ ...valid, DATABASE_URL: "file:./dev.db" }),
    RuntimeConfigError,
  )
})

test("production refuses missing APP_BASE_URL and relative storage roots", () => {
  assert.throws(() => validateRuntimeConfig({ ...valid, APP_BASE_URL: "" }), RuntimeConfigError)
  assert.throws(() => validateRuntimeConfig({ ...valid, UPLOAD_DIR: "uploads" }), RuntimeConfigError)
  assert.throws(() => validateRuntimeConfig({ ...valid, FEEDBACK_DIR: "data/feedback" }), RuntimeConfigError)
  assert.throws(() => validateRuntimeConfig({ ...valid, CACHE_DIR: ".next/cache" }), RuntimeConfigError)
  assert.throws(() => validateRuntimeConfig({ ...valid, CATALOG_ASSET_DIR: "public/properties" }), RuntimeConfigError)
})

test("production requires https APP_BASE_URL except plain http on this machine", () => {
  for (const url of ["http://uketro.ru", "http://192.168.1.10:3001", "ftp://localhost", "not a url"]) {
    assert.throws(() => validateRuntimeConfig({ ...valid, APP_BASE_URL: url }), RuntimeConfigError, url)
  }
  // Стенд e2e на production-сборке: браузеры считают адреса этой машины защищёнными, cookie с Secure работают.
  for (const url of ["http://localhost:3110", "http://127.0.0.1:3110", "http://[::1]:3110"]) {
    assert.equal(validateRuntimeConfig({ ...valid, APP_BASE_URL: url }).appBaseUrl, url)
  }
  assert.equal(validateRuntimeConfig({ ...valid, NODE_ENV: "development", APP_BASE_URL: "http://dev.local:3000" }).appBaseUrl, "http://dev.local:3000")
})

test("production refuses invalid bind address, port, proxy mode, release and features", () => {
  assert.throws(() => validateRuntimeConfig({ ...valid, HOSTNAME: "0.0.0.0" }), RuntimeConfigError)
  assert.throws(() => validateRuntimeConfig({ ...valid, PORT: "abc" }), RuntimeConfigError)
  assert.throws(() => validateRuntimeConfig({ ...valid, UKETRO_TRUST_PROXY: "maybe" }), RuntimeConfigError)
  assert.throws(() => validateRuntimeConfig({ ...valid, RELEASE_ID: "" }), RuntimeConfigError)
  assert.throws(() => validateRuntimeConfig({ ...valid, UKETRO_FEATURE_LANDLORD: "true" }), RuntimeConfigError)
  const withHelpdesk = validateRuntimeConfig({ ...valid, UKETRO_FEATURE_HELPDESK: "true" })
  assert.equal(withHelpdesk.port, 3001)
  const withProperties = validateRuntimeConfig({ ...valid, UKETRO_FEATURE_ADMIN_PROPERTIES: "true" })
  assert.equal(withProperties.port, 3001)
  const withDocuments = validateRuntimeConfig({ ...valid, UKETRO_FEATURE_DOCUMENTS: "true" })
  assert.equal(withDocuments.port, 3001)
  const withReports = validateRuntimeConfig({ ...valid, UKETRO_FEATURE_REPORTS: "true", UKETRO_FEATURE_RATINGS: "true", UKETRO_FEATURE_EXCEL_EXPORT: "true" })
  assert.equal(withReports.port, 3001)
})

test("production accepts modules of stage 2, meters included, and still refuses stage 1 stubs", () => {
  // Модуль приборов готов в Этапе 2 (ТЗ 3.5): флаг включают после приёмки, запуск его не запрещает.
  const withMeters = validateRuntimeConfig({ ...valid, UKETRO_FEATURE_METERS: "true" })
  assert.equal(withMeters.port, 3001)
  for (const key of ["UKETRO_FEATURE_ONE_C", "UKETRO_FEATURE_SBIS", "UKETRO_FEATURE_TENANT_SETTINGS"]) {
    assert.throws(() => validateRuntimeConfig({ ...valid, [key]: "true" }), RuntimeConfigError, key)
  }
})

test("SMTP absence does not fail runtime validation", () => {
  const config = validateRuntimeConfig(valid)
  assert.equal(config.smtpConfigured, false)
  assert.equal(config.port, 3001)
})

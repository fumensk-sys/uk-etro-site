import assert from "node:assert/strict"
import test from "node:test"
import { getEnv, Stage2EnvError } from "../lib/env"
import { createLogger } from "../lib/logger"
import { validateRuntimeConfig } from "../lib/runtime-config.mjs"

test("stage 2 env: empty is valid with defaults", () => {
  const env = getEnv({})
  assert.equal(env.smtp.configured, false)
  assert.equal(env.smtp.port, 587)
  assert.equal(env.vapid, null)
  assert.equal(env.ingest.maxBodyMb, 50)
  assert.equal(env.ingest.tokenSha256, undefined)
})

test("stage 2 env: formats and groups are checked with Russian messages", () => {
  const cases: Array<[Record<string, string>, string]> = [
    [{ SMTP_PORT: "70000" }, "SMTP_PORT"],
    [{ SMTP_SECURE: "yes" }, "SMTP_SECURE"],
    [{ SMTP_HOST: "smtp.example.test" }, "SMTP_FROM"],
    [{ VAPID_PUBLIC_KEY: "a" }, "VAPID_PRIVATE_KEY"],
    [{ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", VAPID_SUBJECT: "ops@x" }, "VAPID_SUBJECT"],
    [{ INGEST_TOKEN_SHA256: "plain-token" }, "INGEST_TOKEN_SHA256"],
    [{ INGEST_MAX_BODY_MB: "0" }, "INGEST_MAX_BODY_MB"],
    [{ NODE_ENV: "production", UKETRO_FEATURE_INGEST: "true" }, "INGEST_TOKEN_SHA256"],
  ]
  for (const [env, code] of cases) {
    assert.throws(
      () => getEnv(env),
      (error: unknown) => error instanceof Stage2EnvError && error.code === code && /[а-я]/.test(error.message),
      JSON.stringify(env),
    )
  }
  const ok = getEnv({ SMTP_HOST: "smtp.example.test", SMTP_FROM: "noreply@example.test", INGEST_TOKEN_SHA256: "A".repeat(64) })
  assert.equal(ok.smtp.configured, true)
  assert.equal(ok.ingest.tokenSha256, "a".repeat(64))
})

test("production start validation includes stage 2 variables", () => {
  const base = {
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://u:p@127.0.0.1:5432/uk_etro",
    APP_BASE_URL: "https://uketro.ru",
    HOSTNAME: "127.0.0.1",
    PORT: "3001",
    RELEASE_ID: "r1",
    UPLOAD_DIR: "/var/lib/uketro/uploads",
    FEEDBACK_DIR: "/var/lib/uketro/feedback",
    CACHE_DIR: "/var/lib/uketro/cache",
    CATALOG_ASSET_DIR: "/var/lib/uketro/catalog",
  } as unknown as NodeJS.ProcessEnv
  assert.equal(validateRuntimeConfig(base).port, 3001)
  assert.throws(() => validateRuntimeConfig({ ...base, INGEST_TOKEN_SHA256: "short" } as NodeJS.ProcessEnv), /INGEST_TOKEN_SHA256/)
})

test("logger writes one JSON line and masks secrets and personal data", () => {
  const lines: string[] = []
  const log = createLogger({ module: "test" }, (line) => lines.push(line), () => new Date("2026-10-06T00:00:00Z"))
  log.child({ requestId: "r1" }).warn("письмо от ivan@example.test", {
    email: "ivan@example.test",
    token: "abc",
    note: "звонить +7 913 000-00-00",
    nested: { password: "x", lastName: "Петров", ok: 1 },
  })
  assert.equal(lines.length, 1)
  const record = JSON.parse(lines[0])
  assert.deepEqual(record, {
    time: "2026-10-06T00:00:00.000Z",
    level: "warn",
    msg: "письмо от [email]",
    module: "test",
    requestId: "r1",
    email: "[personal]",
    token: "[secret]",
    note: "звонить [phone]",
    nested: { password: "[secret]", lastName: "[personal]", ok: 1 },
  })
})

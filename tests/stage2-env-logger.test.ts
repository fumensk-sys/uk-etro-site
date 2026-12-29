import assert from "node:assert/strict"
import test from "node:test"
import { notesStorageKey } from "../components/mail/message-card"
import { clearUketroLocalStorage } from "../lib/auth/client-storage"
import { taskDraftStorageKey } from "../lib/employee/pwa-guards"
import { getEnv, Stage2EnvError } from "../lib/env"
import { createLogger, maskLogFields } from "../lib/logger"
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

test("PII-01: maskLogFields маскирует массивы и дополнительные ключи ПДн (to, fromAddress, normalizedEmail, signerName, inn, *Address), а clearUketroLocalStorage очищает ключи uketro:*", () => {
  const masked = maskLogFields({
    to: ["director@tenant.ru", "buh@tenant.ru"],
    fromAddress: "sender@partner.ru",
    normalizedEmail: "user@example.ru",
    signerName: "Смирнова Анна Петровна",
    inn: "540123456789",
    legalAddress: "г. Новосибирск, ул. Планетная, 30",
    postalAddress: "630015, г. Новосибирск",
    objectAddress: "ул. Планетная, 30 к1",
    ipAddress: "203.0.113.15",
    recipientsList: ["contact@company.ru", "тел. +7 (913) 555-44-33", 42],
    participants: [
      { fromAddress: "a@b.ru", signerName: "Иванов И.И.", role: "FROM" },
      { note: "резервный +7 913 123-45-67" },
    ],
  })

  assert.deepEqual(masked, {
    to: "[personal]",
    fromAddress: "[personal]",
    normalizedEmail: "[personal]",
    signerName: "[personal]",
    inn: "[personal]",
    legalAddress: "[personal]",
    postalAddress: "[personal]",
    objectAddress: "[personal]",
    ipAddress: "[personal]",
    recipientsList: ["[email]", "тел. [phone]", 42],
    participants: [
      { fromAddress: "[personal]", signerName: "[personal]", role: "FROM" },
      { note: "резервный [phone]" },
    ],
  })

  // Имитируем window.localStorage на общем рабочем ПК / сменном смартфоне мастера
  const store = new Map<string, string>([
    [notesStorageKey("msg-101"), JSON.stringify([{ id: "n1", text: "ПДн контрагента", createdAt: "2026-12-29" }])],
    [taskDraftStorageKey("req-55", "complete"), JSON.stringify({ firstName: "Анна", lastName: "Смирнова" })],
    ["uketro:custom-cache", "secret"],
    ["uketro-employee-install-dismissed", "1"],
    ["theme", "light"],
  ])
  const fakeStorage = {
    get length() {
      return store.size
    },
    key(index: number) {
      return [...store.keys()][index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
  }

  const removedCount = clearUketroLocalStorage(fakeStorage)
  assert.equal(removedCount, 3)
  assert.equal(store.has(notesStorageKey("msg-101")), false)
  assert.equal(store.has(taskDraftStorageKey("req-55", "complete")), false)
  assert.equal(store.has("uketro:custom-cache"), false)
  assert.equal(store.get("uketro-employee-install-dismissed"), "1")
  assert.equal(store.get("theme"), "light")
})

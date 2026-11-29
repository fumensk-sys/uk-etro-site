import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { configSchema, loadConfig, readSecret } from "../src/config.js"

const example = path.resolve(import.meta.dirname, "../deploy/config.example.json")

test("пример конфигурации проходит проверку", () => {
  const config = loadConfig(example)
  assert.equal(config.scan.mode, "command")
  assert.equal(config.platform.baseUrl.startsWith("https://"), true)
})

test("http разрешён только для 127.0.0.1, неизвестные поля запрещены", () => {
  const base = JSON.parse(JSON.stringify(loadConfig(example)))
  assert.equal(configSchema.safeParse({ ...base, platform: { ...base.platform, baseUrl: "http://platform.example.ru" } }).success, false)
  assert.equal(configSchema.safeParse({ ...base, platform: { ...base.platform, baseUrl: "http://127.0.0.1:3000" } }).success, true)
  assert.equal(configSchema.safeParse({ ...base, token: "secret-in-config" }).success, false)
})

test("шаблон отражает обследование 20.11.2026: EWS NTLM на srv-mail.uk.local, закрепление SHA-256, relay 587 → PMG 26", () => {
  const config = loadConfig(example, {})
  assert.equal(config.ews.url, "https://srv-mail.uk.local/EWS/Exchange.asmx")
  assert.equal(config.ews.authMode, "ntlm")
  assert.deepEqual(config.ews.tlsPinSha256, ["52E28E0D7A98EDC3219659C9E927BB4AD12E391D697F7AF2A0AF5BA6A0EE198A"])
  assert.deepEqual(config.relay?.routes.map((route) => `${route.name}:${route.host}:${route.port}:${route.starttls}:${route.auth.mode}`), [
    "exchange-587:srv-mail.uk.local:587:required:ntlm",
    "pmg-26:192.168.10.5:26:none:none",
  ])
  assert.ok(config.platform.hmacKeyFile)
})

test("EXCHANGE_TLS_PIN_SHA256 переопределяет закрепление EWS и SMTP с STARTTLS; SHA-1 вместо SHA-256 не принимается", () => {
  const rotated = "AA".repeat(32)
  const config = loadConfig(example, { EXCHANGE_TLS_PIN_SHA256: `${rotated},${"52E28E0D7A98EDC3219659C9E927BB4AD12E391D697F7AF2A0AF5BA6A0EE198A"}` })
  assert.equal(config.ews.tlsPinSha256.length, 2)
  assert.throws(() => loadConfig(example, { EXCHANGE_TLS_PIN_SHA256: "F82C5F03834273BD54089C85A2D26F64DECB3AA3" }))
  const base = JSON.parse(JSON.stringify(loadConfig(example, {})))
  base.relay.routes[0].mystery = "x"
  assert.equal(configSchema.safeParse(base).success, false, "лишние поля маршрута отклоняются")
})

test("секрет читается из каталога учётных данных systemd", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "cred-"))
  writeFileSync(path.join(dir, "platform-token"), "token-value\n")
  assert.equal(readSecret("${CREDENTIALS_DIRECTORY}/platform-token", { CREDENTIALS_DIRECTORY: dir }), "token-value")
  assert.throws(() => readSecret("relative/token", {}))
})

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

test("секрет читается из каталога учётных данных systemd", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "cred-"))
  writeFileSync(path.join(dir, "platform-token"), "token-value\n")
  assert.equal(readSecret("${CREDENTIALS_DIRECTORY}/platform-token", { CREDENTIALS_DIRECTORY: dir }), "token-value")
  assert.throws(() => readSecret("relative/token", {}))
})

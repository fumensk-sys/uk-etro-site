import assert from "node:assert/strict"
import { existsSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { buildMessage, directionOf, type BuildOptions } from "../src/message.js"
import type { Scanner } from "../src/scan.js"
import { EICAR, mail, PDF } from "./support/mail.js"

const fakeScanner: Scanner = async (content) =>
  content.includes("EICAR")
    ? { status: "INFECTED", engine: "test", signature: "Eicar-Test-Signature", scannedAt: "2026-10-06T00:00:00Z" }
    : { status: "CLEAN", engine: "test", signature: null, scannedAt: "2026-10-06T00:00:00Z" }

function options(overrides: Partial<BuildOptions> = {}): BuildOptions {
  return {
    connectorId: "etro-connector-01",
    source: { key: "exchange-main", kind: "EXCHANGE_MAILBOX" },
    item: { key: "item-1", folder: "inbox", receivedAt: null },
    internalDomains: ["uk.example.ru"],
    excludedAddresses: [],
    maxAttachmentBytes: 1024,
    scanner: fakeScanner,
    quarantineDir: mkdtempSync(path.join(tmpdir(), "quarantine-")),
    ...overrides,
  }
}

test("кириллица в заголовках (UTF-8) и тексте (KOI8-R) разбирается без искажений", async () => {
  const { payload } = await buildMessage(mail({ id: 1 }), options())
  assert.equal(payload.message.subject, "Счёт № 1")
  assert.equal(payload.message.from.name, "Бухгалтерия")
  assert.equal(payload.message.text.trim(), "Добрый день! Документы во вложении.")
  assert.equal(payload.message.messageId, "<fixture-1@mail.example.ru>")
  assert.equal(payload.message.direction, "INBOUND")
})

test("адреса из списка исключений не передаются", async () => {
  const { payload } = await buildMessage(mail({ id: 2, to: "arenda@uk.example.ru, director@uk.example.ru", cc: "Secret@UK.example.ru" }), options({ excludedAddresses: ["director@uk.example.ru", "secret@uk.example.ru"] }))
  assert.deepEqual(payload.message.to.map((a) => a.address), ["arenda@uk.example.ru"])
  assert.deepEqual(payload.message.cc, [])
})

test("направление по внутренним доменам", () => {
  assert.equal(directionOf("a@uk.example.ru", ["b@tenant.example.ru"], ["uk.example.ru"]), "OUTBOUND")
  assert.equal(directionOf("a@uk.example.ru", ["b@uk.example.ru"], ["uk.example.ru"]), "INTERNAL")
  assert.equal(directionOf("a@tenant.example.ru", ["b@uk.example.ru"], ["uk.example.ru"]), "INBOUND")
  assert.equal(directionOf(null, [], ["uk.example.ru"]), "UNKNOWN")
})

test("вложения: чистое к отправке, заражённое в карантин на VM, архив и большое — на ручной разбор", async () => {
  const opts = options()
  const quarantined: string[] = []
  const { payload, contents } = await buildMessage(mail({
    id: 3,
    attachments: [
      { name: "Счёт.pdf", type: "application/pdf", content: PDF },
      { name: "акт.pdf", type: "application/pdf", content: EICAR },
      { name: "docs.zip", type: "application/zip", content: Buffer.from("PK\x03\x04zip") },
      { name: "big.pdf", type: "application/pdf", content: Buffer.alloc(2048, 1) },
    ],
  }), { ...opts, onQuarantine: (entry) => quarantined.push(entry.sha256) })
  assert.deepEqual(payload.message.attachments.map((a) => [a.connectorState, a.connectorReason]), [
    ["SEND", null],
    ["QUARANTINED", "INFECTED"],
    ["REJECTED", "ARCHIVE"],
    ["REJECTED", "TOO_LARGE"],
  ])
  assert.equal(payload.message.attachments[1]?.scan.signature, "Eicar-Test-Signature")
  assert.deepEqual([...contents.keys()], [payload.message.attachments[0]!.sha256])
  assert.equal(existsSync(path.join(opts.quarantineDir, quarantined[0]!)), true)
})

test("без антивируса вложение не считается чистым и не передаётся", async () => {
  const { payload, contents } = await buildMessage(mail({ id: 4, attachments: [{ name: "a.pdf", type: "application/pdf", content: PDF }] }), options({ scanner: async () => ({ status: "NOT_SCANNED", engine: null, signature: null, scannedAt: null }) }))
  assert.equal(payload.message.attachments[0]?.connectorReason, "NOT_SCANNED")
  assert.equal(contents.size, 0)
})

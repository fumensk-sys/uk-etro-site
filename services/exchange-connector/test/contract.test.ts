import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import type { ZodTypeAny } from "zod"
import { buildMessage } from "../src/message.js"
import {
  blobResponseSchema,
  errorResponseSchema,
  errorsResponseSchema,
  heartbeatResponseSchema,
  lookupResponseSchema,
  messageResponseSchema,
} from "../src/platform/schema.js"
import { notScanned } from "../src/scan.js"
import { mail, PDF } from "./support/mail.js"

// Общие примеры контракта лежат в docs/ingest-api/ в корне репозитория; платформа проверяет их своими схемами.
const examples = path.resolve(import.meta.dirname, "../../../docs/ingest-api")
const read = (name: string) => JSON.parse(readFileSync(path.join(examples, name), "utf8")) as Record<string, unknown>

const responses: Array<[string, ZodTypeAny]> = [
  ["message-response.json", messageResponseSchema],
  ["blob-response.json", blobResponseSchema],
  ["lookup-response-found.json", lookupResponseSchema],
  ["lookup-response-not-found.json", lookupResponseSchema],
  ["heartbeat-response.json", heartbeatResponseSchema],
  ["errors-response.json", errorsResponseSchema],
  ["error-response.json", errorResponseSchema],
]

for (const [name, schema] of responses) {
  test(`коннектор принимает пример ответа ${name}`, () => {
    const result = schema.safeParse(read(name))
    assert.equal(result.success, true, result.success ? "" : JSON.stringify(result.error.issues))
  })
}

test("ответ с лишним полем (например, адресом или командой) не принимается", () => {
  assert.equal(messageResponseSchema.safeParse({ ...read("message-response.json"), redirect: "https://evil.example" }).success, false)
})

function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.length ? [shape(value[0])] : []
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, shape(item)]))
  }
  return value === null ? "nullable" : typeof value
}

test("запрос коннектора POST /messages совпадает по составу полей с примером контракта", async () => {
  const { payload } = await buildMessage(mail({ id: 1, attachments: [{ name: "Счёт.pdf", type: "application/pdf", content: PDF }] }), {
    connectorId: "etro-connector-01",
    source: { key: "exchange-main", kind: "EXCHANGE_MAILBOX" },
    item: { key: "item-1", folder: "inbox", receivedAt: "2026-10-06T03:15:20Z" },
    internalDomains: ["uk.example.ru"],
    excludedAddresses: [],
    maxAttachmentBytes: 1024 * 1024,
    scanner: async () => ({ status: "CLEAN", engine: "test", signature: null, scannedAt: "2026-10-06T03:15:25Z" }),
    quarantineDir: "/nonexistent",
  })
  const example = read("message-request.json") as { message: { attachments: unknown[] } }
  example.message.attachments = example.message.attachments.slice(0, 1)
  const normalize = (value: unknown) => JSON.stringify(shape(value)).replaceAll('"nullable"', '"string"')
  assert.equal(normalize(payload), normalize(example))
  void notScanned
})

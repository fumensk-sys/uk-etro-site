import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import type { ZodTypeAny } from "zod"
import {
  blobResponseSchema,
  errorResponseSchema,
  errorsRequestSchema,
  errorsResponseSchema,
  heartbeatRequestSchema,
  heartbeatResponseSchema,
  lookupResponseSchema,
  messageRequestSchema,
  messageResponseSchema,
} from "../lib/mail/ingest/schema"

const dir = path.join(process.cwd(), "docs/ingest-api")
const read = (name: string) => JSON.parse(readFileSync(path.join(dir, name), "utf8")) as unknown

const examples: Array<[string, ZodTypeAny]> = [
  ["message-request.json", messageRequestSchema],
  ["message-response.json", messageResponseSchema],
  ["blob-response.json", blobResponseSchema],
  ["lookup-response-found.json", lookupResponseSchema],
  ["lookup-response-not-found.json", lookupResponseSchema],
  ["heartbeat-request.json", heartbeatRequestSchema],
  ["heartbeat-response.json", heartbeatResponseSchema],
  ["errors-request.json", errorsRequestSchema],
  ["errors-response.json", errorsResponseSchema],
  ["error-response.json", errorResponseSchema],
]

for (const [name, schema] of examples) {
  test(`пример ${name} соответствует схеме`, () => {
    const result = schema.safeParse(read(name))
    assert.equal(result.success, true, result.success ? "" : JSON.stringify(result.error.issues))
  })
}

test("тело вложения в примерах совпадает с заявленными sha256 и размером", () => {
  const body = readFileSync(path.join(dir, "attachment-2.bin"))
  const request = messageRequestSchema.parse(read("message-request.json"))
  const attachment = request.message.attachments.find((item) => item.partKey === "2")!
  assert.equal(attachment.size, body.length)
  assert.equal(attachment.sha256, createHash("sha256").update(body).digest("hex"))
})

test("схема запроса отклоняет повтор partKey и чужую версию", () => {
  const request = read("message-request.json") as { schemaVersion: number; message: { attachments: Array<{ partKey: string }> } }
  assert.equal(messageRequestSchema.safeParse({ ...request, schemaVersion: 2 }).success, false)
  const twice = structuredClone(request)
  twice.message.attachments[1].partKey = "2"
  assert.equal(messageRequestSchema.safeParse(twice).success, false)
})

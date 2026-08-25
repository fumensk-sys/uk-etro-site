import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { appendFeedbackRecord } from "../lib/feedback-storage"

test("feedback store writes a sanitized receipt and never keeps secrets", async () => {
  const dir = mkdtempSync(join(tmpdir(), "uketro-feedback-"))
  const result = await appendFeedbackRecord({
    directory: dir,
    record: {
      name: "Анна",
      message: "Нужно помещение",
      email: "anna@example.ru",
      password: "secret-should-drop",
      token: "reset-should-drop",
    },
    now: () => new Date("2026-08-24T12:00:00.000Z"),
    randomId: () => "receipt-1",
  })
  assert.equal(result.receiptId, "receipt-1")
  const stored = readFileSync(join(dir, "feedback.jsonl"), "utf8")
  assert.match(stored, /receipt-1/)
  assert.doesNotMatch(stored, /secret-should-drop/)
  assert.doesNotMatch(stored, /reset-should-drop/)
})

test("production feedback store refuses a relative directory", async () => {
  await assert.rejects(
    () =>
      appendFeedbackRecord({
        directory: "data",
        record: { name: "A", message: "B" },
        production: true,
      }),
    /FEEDBACK_DIR/,
  )
})

import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { Queue } from "../src/queue.js"

const file = () => path.join(mkdtempSync(path.join(tmpdir(), "queue-")), "queue.sqlite")

test("элементы и контрольная точка переживают перезапуск, повтор элемента не создаёт дубль", () => {
  const db = file()
  const first = new Queue(db)
  assert.equal(first.enqueue("exchange-main", [{ itemKey: "a", changeKey: "1", folder: "inbox" }, { itemKey: "b", changeKey: "1", folder: "inbox" }], "s:2"), 2)
  first.close()
  const second = new Queue(db)
  assert.equal(second.getSyncState("exchange-main"), "s:2")
  assert.equal(second.enqueue("exchange-main", [{ itemKey: "a", changeKey: "1", folder: "inbox" }], "s:2"), 0)
  assert.deepEqual(second.due().map((item) => item.itemKey), ["a", "b"])
  second.close()
})

test("отложенный элемент не берётся в работу до срока, retry возвращает ошибочные", () => {
  let now = 1_000
  const queue = new Queue(":memory:", () => now)
  queue.enqueue("s", [{ itemKey: "a", changeKey: null, folder: null }], "x")
  queue.defer("s", "a", "UNCERTAIN", 500)
  assert.equal(queue.due().length, 0)
  now += 500
  assert.equal(queue.due().length, 1)
  queue.storeMime("s", "a", Buffer.from("mime"), null)
  queue.fail("s", "a", "PLATFORM_REJECTED")
  assert.equal(queue.counts().failed, 1)
  assert.equal(queue.retryFailed(), 1)
  assert.equal(queue.get("s", "a")?.state, "FETCHED")
})

test("подтверждённый элемент освобождает исходный MIME", () => {
  const queue = new Queue(":memory:")
  queue.enqueue("s", [{ itemKey: "a", changeKey: null, folder: null }], "x")
  queue.storeMime("s", "a", Buffer.from("mime"), null)
  queue.setState("s", "a", "ACKED", { platformId: "m1" })
  assert.equal(queue.getMime("s", "a"), null)
  assert.equal(queue.counts().acked, 1)
})

test("ошибка с тем же ключом обновляется, решённая уходит на платформу ещё раз с resolvedAt", () => {
  const queue = new Queue(":memory:")
  const entry = { key: "item:s:a:SEND", stage: "SEND" as const, code: "X", message: "m", sourceKey: "s", itemKey: "a" }
  queue.recordError(entry)
  queue.recordError(entry)
  const [first] = queue.unreportedErrors()
  assert.equal(first?.attempts, 2)
  queue.markReported([entry.key])
  assert.equal(queue.unreportedErrors().length, 0)
  queue.resolveErrors("item:s:a:")
  const [resolved] = queue.unreportedErrors()
  assert.ok(resolved?.resolvedAt)
})

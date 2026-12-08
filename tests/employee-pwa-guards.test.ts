import assert from "node:assert/strict"
import test from "node:test"
import {
  COMPRESS_JPEG_QUALITY,
  COMPRESS_MAX_SIDE,
  compressImageWithDeps,
  type CompressCanvasLike,
} from "../lib/employee/compress-image"
import {
  ACTION_COOLDOWN_MS,
  HOLD_CONFIRM_MS,
  MAX_QUEUED_PHOTOS_PER_TASK,
  holdProgressRatio,
  isActionCooldownActive,
  nextActionCooldownUntil,
  parseTaskDraft,
  planTaskQueueAdmission,
  retryDelayMs,
  taskDraftStorageKey,
} from "../lib/employee/pwa-guards"
import { createMemoryQueueBackend, createUploadQueueStore } from "../components/employee/upload-store"

// Полевой PWA 2.0 (/employee): анти-даблтап 450 мс, удержание 600 мс, очередь IndexedDB/память, анти-OOM сжатие.

test("anti-double-tap cooldown locks primary button for 450ms and hold progress clamps to 0..1 at 600ms", () => {
  assert.equal(ACTION_COOLDOWN_MS, 450)
  assert.equal(HOLD_CONFIRM_MS, 600)

  const until = nextActionCooldownUntil(10_000)
  assert.equal(until, 10_450)
  assert.equal(isActionCooldownActive(until, 10_000), true)
  assert.equal(isActionCooldownActive(until, 10_449), true)
  assert.equal(isActionCooldownActive(until, 10_450), false)

  assert.equal(holdProgressRatio(-10), 0)
  assert.equal(holdProgressRatio(0), 0)
  assert.equal(holdProgressRatio(300), 0.5)
  assert.equal(holdProgressRatio(600), 1)
  assert.equal(holdProgressRatio(950), 1)
})

test("retry backoff grows exponentially and caps at 60s; queue admission caps at 20 photos per task", () => {
  assert.equal(retryDelayMs(1), 2_000)
  assert.equal(retryDelayMs(2), 4_000)
  assert.equal(retryDelayMs(3), 8_000)
  assert.equal(retryDelayMs(4), 16_000)
  assert.equal(retryDelayMs(5), 32_000)
  assert.equal(retryDelayMs(6), 60_000)
  assert.equal(retryDelayMs(12), 60_000)

  assert.equal(MAX_QUEUED_PHOTOS_PER_TASK, 20)
  assert.deepEqual(planTaskQueueAdmission(0, 5), { allowedCount: 5, rejectedCount: 0, limitReached: false })
  assert.deepEqual(planTaskQueueAdmission(18, 5), { allowedCount: 2, rejectedCount: 3, limitReached: true })
  assert.deepEqual(planTaskQueueAdmission(20, 1), { allowedCount: 0, rejectedCount: 1, limitReached: true })
})

test("upload queue store enforces 20-photo cap per task, tracks total pending count and schedules backoff", async () => {
  const store = createUploadQueueStore(createMemoryQueueBackend())
  const sampleBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/jpeg" })

  for (let index = 0; index < MAX_QUEUED_PHOTOS_PER_TASK; index += 1) {
    const added = await store.enqueue({
      key: `k-${index}`,
      taskId: "t1",
      stage: "after",
      fileName: `photo-${index}.jpg`,
      mime: "image/jpeg",
      blob: sampleBlob,
      createdAt: 1000 + index,
    })
    assert.equal(added.ok, true)
  }

  // 21-е фото по той же заявке отклоняется, но другая заявка имеет собственный лимит 20.
  const overflow = await store.enqueue({
    key: "k-overflow",
    taskId: "t1",
    stage: "after",
    fileName: "extra.jpg",
    mime: "image/jpeg",
    blob: sampleBlob,
    createdAt: 2000,
  })
  assert.equal(overflow.ok, false)
  assert.match(overflow.error, /20 фото/)

  const otherTask = await store.enqueue({
    key: "k-t2",
    taskId: "t2",
    stage: "before",
    fileName: "other.jpg",
    mime: "image/jpeg",
    blob: sampleBlob,
    createdAt: 2001,
  })
  assert.equal(otherTask.ok, true)
  assert.equal(store.getTaskPendingCount("t1"), 20)
  assert.equal(store.getTaskPendingCount("t2"), 1)
  assert.equal(store.getTotalPendingCount(), 21)

  // После сбоя отправки сохраняются attempts и nextRetryAt по backoff.
  const failed = await store.markFailed("k-0", "t1", "Нет связи", 50_000)
  assert.equal(failed?.attempts, 1)
  assert.equal(failed?.nextRetryAt, 52_000)
  const failedAgain = await store.markFailed("k-0", "t1", "Нет связи", 52_000)
  assert.equal(failedAgain?.attempts, 2)
  assert.equal(failedAgain?.nextRetryAt, 56_000)

  // После успешной отправки запись удаляется и счётчик падает.
  await store.remove("k-t2", "t2")
  assert.equal(store.getTaskPendingCount("t2"), 0)
  assert.equal(store.getTotalPendingCount(), 20)
})

test("anti-OOM image compression reuses one canvas, scales to 2048px JPEG 0.8, releases memory to 1x1 and falls back on empty blob", async () => {
  assert.equal(COMPRESS_MAX_SIDE, 2048)
  assert.equal(COMPRESS_JPEG_QUALITY, 0.8)

  let clearCalls = 0
  let drawnWidth = 0
  let drawnHeight = 0
  let capturedQuality: number | undefined
  let capturedMime: string | undefined
  let closedBitmaps = 0
  let blobFactory: () => Blob | null = () => new Blob([new Uint8Array(64)], { type: "image/jpeg" })

  const sharedCanvas: CompressCanvasLike = {
    width: 0,
    height: 0,
    getContext() {
      return {
        fillStyle: "",
        fillRect() {},
        clearRect() {
          clearCalls += 1
        },
        drawImage(_img, _x, _y, w, h) {
          drawnWidth = w
          drawnHeight = h
        },
      }
    },
    toBlob(cb, type, quality) {
      capturedMime = type
      capturedQuality = quality
      cb(blobFactory())
    },
  }

  const bigOriginal = new Blob([new Uint8Array(4096)], { type: "image/png" })
  const compressed = await compressImageWithDeps(bigOriginal, {
    decode: async () => ({
      width: 4096,
      height: 3072,
      close() {
        closedBitmaps += 1
      },
    }),
    getCanvas: () => sharedCanvas,
  })

  assert.equal(drawnWidth, 2048)
  assert.equal(drawnHeight, 1536)
  assert.equal(capturedMime, "image/jpeg")
  assert.equal(capturedQuality, 0.8)
  assert.equal(compressed.size, 64)
  assert.equal(closedBitmaps, 1)
  // Память холста обязательно освобождена до 1×1.
  assert.equal(sharedCanvas.width, 1)
  assert.equal(sharedCanvas.height, 1)
  assert.ok(clearCalls >= 2)

  // При пустом/нулевом blob (OOM Safari) возвращается исходный файл, а холст всё равно очищен.
  blobFactory = () => new Blob([], { type: "image/jpeg" })
  const fallbackEmpty = await compressImageWithDeps(bigOriginal, {
    decode: async () => ({
      width: 3000,
      height: 2000,
      close() {
        closedBitmaps += 1
      },
    }),
    getCanvas: () => sharedCanvas,
  })
  assert.equal(fallbackEmpty, bigOriginal)
  assert.equal(sharedCanvas.width, 1)
  assert.equal(sharedCanvas.height, 1)
  assert.equal(closedBitmaps, 2)

  // При ошибке декодирования (например HEIC) также возвращается оригинал.
  const fallbackDecode = await compressImageWithDeps(bigOriginal, {
    decode: async () => {
      throw new Error("Unsupported image")
    },
    getCanvas: () => sharedCanvas,
  })
  assert.equal(fallbackDecode, bigOriginal)
})

test("task draft storage parses valid non-empty drafts and ignores empty or corrupt entries", () => {
  assert.equal(taskDraftStorageKey("req-1", "complete"), "uketro:employee:draft:req-1:complete")
  assert.equal(parseTaskDraft(null), null)
  assert.equal(parseTaskDraft("{bad json"), null)
  assert.equal(parseTaskDraft(JSON.stringify({ comment: "   ", savedAt: "2026-12-01T00:00:00Z" })), null)

  const parsed = parseTaskDraft(
    JSON.stringify({
      acceptance: "ABSENT",
      acceptanceReason: "Ключ на охране",
      comment: "Заменил клапан",
      savedAt: "2026-12-01T00:00:00Z",
    }),
  )
  assert.equal(parsed?.acceptance, "ABSENT")
  assert.equal(parsed?.acceptanceReason, "Ключ на охране")
  assert.equal(parsed?.comment, "Заменил клапан")
})

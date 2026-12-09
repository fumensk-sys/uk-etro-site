import type { ConnectorConfig } from "./config.js"
import { EwsError, type EwsClient } from "./ews/client.js"
import { TransportError } from "./http.js"
import type { Logger } from "./log.js"
import { buildMessage, type ParsedMessage } from "./message.js"
import type { PlatformClient, PlatformResult } from "./platform/client.js"
import type { LookupResponse, MessageResponse } from "./platform/schema.js"
import type { Queue, QueueItem } from "./queue.js"
import type { Scanner } from "./scan.js"

// Конвейер коннектора (docs/CONNECTOR.md, раздел 3):
// ящик → очередь (с контрольной точкой) → разбор и проверка → платформа → сверка → подтверждение.

export const VERSION = "0.1.0"

export type ConnectorDeps = {
  config: ConnectorConfig
  queue: Queue
  ews: EwsClient
  platform: PlatformClient
  scanner: Scanner
  log: Logger
  now?: () => number
  random?: () => number
}

export class Connector {
  private readonly now: () => number
  private readonly random: () => number
  private readonly startedAt: string
  // 401 от платформы: отправка останавливается до перезапуска службы с исправленным токеном.
  sendingBlocked = false

  constructor(private readonly deps: ConnectorDeps) {
    this.now = deps.now ?? (() => Date.now())
    this.random = deps.random ?? Math.random
    this.startedAt = new Date(this.now()).toISOString()
  }

  private get sourceKey() {
    return this.deps.config.source.key
  }

  private backoff(attempts: number, hintMs: number | null = null): number {
    const { baseSeconds, maxSeconds } = this.deps.config.retry
    const exponential = Math.min(baseSeconds * 2 ** Math.min(attempts, 20), maxSeconds) * 1000
    return Math.max(hintMs ?? 0, Math.round(exponential * (0.5 + this.random() * 0.5)))
  }

  // Новые элементы ящика → очередь. Контрольная точка сдвигается в той же транзакции.
  async syncOnce(): Promise<{ added: number }> {
    const { queue, ews, log } = this.deps
    let added = 0
    for (let page = 0; page < 1000; page += 1) {
      let result
      try {
        result = await ews.syncFolderItems(queue.getSyncState(this.sourceKey))
      } catch (error) {
        if (error instanceof EwsError && error.code === "ErrorInvalidSyncStateData") {
          // Состояние синхронизации устарело: полная пересинхронизация, дубли отсекают очередь и платформа.
          log("warn", "ews.resync", { source: this.sourceKey })
          queue.resetSyncState(this.sourceKey)
          continue
        }
        const code = error instanceof EwsError ? error.code : error instanceof TransportError ? "EWS_UNAVAILABLE" : "EWS_FAILED"
        queue.markSourceError(this.sourceKey, code)
        queue.recordError({ key: `source:${this.sourceKey}:FETCH`, stage: "FETCH", code, message: "Не удалось получить список писем из ящика", sourceKey: this.sourceKey, itemKey: null })
        log("warn", "ews.sync_failed", { source: this.sourceKey, code })
        return { added }
      }
      added += queue.enqueue(
        this.sourceKey,
        result.changes.map((change) => ({ itemKey: change.itemKey, changeKey: change.changeKey, folder: this.deps.config.ews.folder })),
        result.syncState,
      )
      if (result.includesLast) break
    }
    queue.resolveErrors(`source:${this.sourceKey}:FETCH`)
    if (added > 0) log("info", "ews.enqueued", { source: this.sourceKey, added })
    return { added }
  }

  async processDue(limit = 50): Promise<number> {
    if (this.sendingBlocked) return 0
    let processed = 0
    for (const item of this.deps.queue.due(limit)) {
      await this.processItem(item)
      processed += 1
      if (this.sendingBlocked) break
    }
    return processed
  }

  private itemErrorKey(item: QueueItem, stage: string) {
    return `item:${item.sourceKey}:${item.itemKey}:${stage}`
  }

  private fail(item: QueueItem, stage: "FETCH" | "PARSE" | "SEND", code: string, message: string) {
    this.deps.queue.fail(item.sourceKey, item.itemKey, code)
    this.deps.queue.recordError({ key: this.itemErrorKey(item, stage), stage, code, message, sourceKey: item.sourceKey, itemKey: item.itemKey })
    this.deps.log("error", "item.failed", { item: item.itemKey, stage, code })
  }

  private defer(item: QueueItem, code: string, hintMs: number | null = null) {
    this.deps.queue.defer(item.sourceKey, item.itemKey, code, this.backoff(item.attempts, hintMs))
    this.deps.log("warn", "item.deferred", { item: item.itemKey, code })
  }

  async processItem(item: QueueItem): Promise<void> {
    const { queue, ews, config } = this.deps
    if (item.state === "NEW") {
      try {
        const fetched = await ews.getMime(item.itemKey, config.maxAttachmentBytes * 4)
        queue.storeMime(item.sourceKey, item.itemKey, fetched.mime, fetched.receivedAt)
      } catch (error) {
        if (error instanceof EwsError && error.code === "ErrorItemNotFound") {
          this.fail(item, "FETCH", "ITEM_NOT_FOUND", "Письмо удалено из служебного ящика до загрузки")
          return
        }
        this.defer(item, error instanceof EwsError ? error.code : "EWS_UNAVAILABLE", error instanceof EwsError ? error.backOffMs : null)
        return
      }
      item = queue.get(item.sourceKey, item.itemKey)!
    }

    const mime = queue.getMime(item.sourceKey, item.itemKey)
    if (!mime) {
      this.fail(item, "PARSE", "MIME_MISSING", "В очереди нет исходного письма")
      return
    }
    let parsed: ParsedMessage
    try {
      parsed = await buildMessage(mime, {
        connectorId: config.connectorId,
        source: config.source,
        item: { key: item.itemKey, folder: item.folder, receivedAt: item.receivedAt },
        internalDomains: config.internalDomains,
        excludedAddresses: config.excludedAddresses,
        maxAttachmentBytes: config.maxAttachmentBytes,
        scanner: this.deps.scanner,
        quarantineDir: config.quarantineDir,
        onQuarantine: (entry) => queue.addQuarantine({ ...entry, sourceKey: item.sourceKey, itemKey: item.itemKey }),
        allowCidImages: config.html.allowCidImages,
      })
    } catch {
      this.fail(item, "PARSE", "MIME_PARSE_FAILED", "Не удалось разобрать письмо")
      return
    }

    // После неясного результата — сначала сверка, а не повтор вслепую (п. 3.6.7).
    let accepted: MessageResponse | Extract<LookupResponse, { found: true }> | null = null
    if (item.state === "UNCERTAIN" || item.state === "RECEIVING") {
      const found = await this.deps.platform.lookup(item.sourceKey, item.itemKey)
      if (!this.handled(item, found)) return
      if (found.kind === "ok" && found.value.found) accepted = found.value
    }
    if (!accepted) {
      queue.setState(item.sourceKey, item.itemKey, "UNCERTAIN")
      const posted = await this.deps.platform.postMessage(parsed.payload)
      if (!this.handled(item, posted)) return
      if (posted.kind !== "ok") return
      accepted = posted.value
    }
    queue.setState(item.sourceKey, item.itemKey, "RECEIVING", { platformId: accepted.id })

    for (const upload of accepted.uploads) {
      const content = parsed.contents.get(upload.sha256)
      if (!content || content.length !== upload.size) {
        this.fail(item, "SEND", "UPLOAD_UNKNOWN", "Платформа запросила содержимое, которого нет в письме")
        return
      }
      const put = await this.deps.platform.putBlob(upload.sha256, content)
      if (put.kind === "rejected" && put.code === "BLOB_NOT_EXPECTED") continue
      if (!this.handled(item, put)) return
    }

    const confirm = await this.deps.platform.lookup(item.sourceKey, item.itemKey)
    if (!this.handled(item, confirm)) return
    if (confirm.kind === "ok" && confirm.value.found && confirm.value.state === "COMPLETE") {
      queue.setState(item.sourceKey, item.itemKey, "ACKED")
      queue.resolveErrors(`item:${item.sourceKey}:${item.itemKey}:`)
      queue.markSuccess(item.sourceKey)
      this.deps.log("info", "item.acked", { item: item.itemKey })
      return
    }
    this.defer(item, "NOT_COMPLETE")
  }

  // true — можно продолжать; false — элемент отложен, отклонён или отправка остановлена.
  private handled<T>(item: QueueItem, result: PlatformResult<T>): boolean {
    switch (result.kind) {
      case "ok":
        return true
      case "unauthorized":
        this.sendingBlocked = true
        this.deps.queue.recordError({ key: "platform:UNAUTHORIZED", stage: "CONFIG", code: "PLATFORM_UNAUTHORIZED", message: "Платформа отклонила токен коннектора, отправка остановлена", sourceKey: null, itemKey: null })
        this.deps.log("error", "platform.unauthorized")
        return false
      case "retry":
        this.defer(item, result.code, result.retryAfterMs)
        return false
      case "uncertain":
        this.defer(item, "UNCERTAIN")
        return false
      case "rejected":
        if (result.code === "SHA256_MISMATCH" || result.code === "SIZE_MISMATCH") {
          // Повреждение при передаче: при следующей попытке файл перечитывается из очереди.
          this.defer(item, result.code)
          return false
        }
        this.fail(item, "SEND", "PLATFORM_REJECTED", `Платформа отклонила запрос: ${result.code}`)
        return false
    }
  }

  heartbeatPayload(status: "OK" | "DEGRADED" | "STOPPING") {
    const counts = this.deps.queue.counts()
    const sources = this.deps.queue.sources()
    const lastSuccess = sources.map((source) => source.lastSuccessAt).filter((value): value is string => value !== null).sort().at(-1) ?? null
    return {
      schemaVersion: 1,
      connectorId: this.deps.config.connectorId,
      version: VERSION,
      status,
      startedAt: this.startedAt,
      sentAt: new Date(this.now()).toISOString(),
      lastSuccessAt: lastSuccess,
      queue: { pending: counts.pending, uncertain: counts.uncertain, failed: counts.failed, quarantined: counts.quarantined },
      sources: sources.map((source) => ({ key: source.key, kind: this.deps.config.source.kind, lastSyncAt: source.lastSyncAt, lastErrorCode: source.lastErrorCode })),
    }
  }

  // Состояние службы и очередь ошибок на платформу (п. 3.6.10).
  async report(stopping = false): Promise<void> {
    const counts = this.deps.queue.counts()
    const open = this.deps.queue.openErrors()
    const status = stopping ? "STOPPING" : counts.failed > 0 || open.length > 0 || this.sendingBlocked ? "DEGRADED" : "OK"
    const heartbeat = await this.deps.platform.heartbeat(this.heartbeatPayload(status))
    if (heartbeat.kind !== "ok") {
      this.deps.log("warn", "platform.heartbeat_failed", {
        kind: heartbeat.kind,
        ...(heartbeat.kind === "uncertain" ? { reason: heartbeat.reason } : {}),
        ...(heartbeat.kind === "retry" ? { code: heartbeat.code, retryAfterMs: heartbeat.retryAfterMs } : {}),
        ...(heartbeat.kind === "rejected" ? { status: heartbeat.status, code: heartbeat.code } : {}),
      })
    }
    if (heartbeat.kind === "unauthorized") return
    const pending = this.deps.queue.unreportedErrors(100)
    if (pending.length === 0) return
    const sent = await this.deps.platform.reportErrors({ schemaVersion: 1, connectorId: this.deps.config.connectorId, errors: pending })
    if (sent.kind === "ok") this.deps.queue.markReported(pending.map((entry) => entry.key))
  }
}

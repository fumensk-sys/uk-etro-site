import { randomUUID } from "node:crypto"
import {
  UniqueConflictError,
  type ErrorRecord,
  type HeartbeatRecord,
  type IngestRepository,
  type MessageView,
  type NewAttachment,
  type NewMessage,
  type OriginInput,
} from "../../lib/mail/ingest/repository"

type StoredMessage = Omit<NewMessage, "attachments"> & { id: string; attachments: Array<NewAttachment & { id: string }> }

export function createMemoryIngestRepository() {
  const sources = new Map<string, { id: string; key: string; kind: string; enabled: boolean }>()
  const messages = new Map<string, StoredMessage>()
  const origins: Array<OriginInput & { messageId: string }> = []
  const blobs = new Map<string, { size: number; detectedType: string; storageKey: string }>()
  const heartbeats = new Map<string, HeartbeatRecord>()
  const errors = new Map<string, ErrorRecord>()

  const toView = (message: StoredMessage): MessageView => ({
    id: message.id,
    state: message.state,
    attachments: message.attachments
      .map(({ id, partKey, fileName, contentId, scanStatus, state, reason, sha256, size }) => ({
        id,
        partKey,
        fileName,
        contentId,
        scanStatus,
        state,
        reason,
        sha256,
        size,
      }))
      .sort((a, b) => a.partKey.localeCompare(b.partKey)),
  })

  const repo: IngestRepository = {
    async ensureSource(key, kind) {
      let source = sources.get(key)
      if (!source) {
        source = { id: randomUUID(), key, kind, enabled: true }
        sources.set(key, source)
      }
      return { id: source.id, enabled: source.enabled }
    },
    async findSource(key) {
      const source = sources.get(key)
      return source ? { id: source.id, enabled: source.enabled } : null
    },
    async findByOrigin(sourceId, itemKey) {
      const origin = origins.find((row) => row.sourceId === sourceId && row.itemKey === itemKey)
      return origin ? toView(messages.get(origin.messageId)!) : null
    },
    async findByDedupKey(dedupKey) {
      const message = [...messages.values()].find((row) => row.dedupKey === dedupKey)
      return message ? toView(message) : null
    },
    async hasMessageId(messageId) {
      return [...messages.values()].some((row) => row.messageId === messageId)
    },
    async findBlobs(sha256) {
      return new Map(sha256.filter((sha) => blobs.has(sha)).map((sha) => [sha, blobs.get(sha)!]))
    },
    async createMessage(message, origin) {
      if ([...messages.values()].some((row) => row.dedupKey === message.dedupKey)) throw new UniqueConflictError()
      if (origins.some((row) => row.sourceId === origin.sourceId && row.itemKey === origin.itemKey)) throw new UniqueConflictError()
      const stored: StoredMessage = {
        ...message,
        id: randomUUID(),
        attachments: message.attachments.map((attachment) => ({ ...attachment, id: randomUUID() })),
      }
      messages.set(stored.id, stored)
      origins.push({ ...origin, messageId: stored.id })
      return toView(stored)
    },
    async addOrigin(messageId, origin) {
      if (origins.some((row) => row.sourceId === origin.sourceId && row.itemKey === origin.itemKey)) return
      origins.push({ ...origin, messageId })
    },
    async repairAttachments(messageId, updates) {
      const message = messages.get(messageId)
      if (!message) throw new Error(`Message not found: ${messageId}`)
      for (const item of updates) {
        const attachment = message.attachments.find(
          (row) =>
            row.id === item.id &&
            (row.scanStatus === "ERROR" || row.scanStatus === "NOT_SCANNED") &&
            row.state !== "STORED",
        )
        if (!attachment) continue
        Object.assign(attachment, {
          detectedType: item.detectedType,
          size: item.size,
          sha256: item.sha256,
          scanStatus: item.scanStatus,
          scanEngine: item.scanEngine,
          scanSignature: item.scanSignature,
          scannedAt: item.scannedAt,
          state: item.state,
          reason: item.reason,
        })
      }
      const awaitingCount = message.attachments.filter((row) => row.state === "AWAITING_UPLOAD").length
      let completed = false
      if (awaitingCount > 0) {
        if (message.state === "COMPLETE") message.state = "RECEIVING"
      } else if (message.state === "RECEIVING") {
        message.state = "COMPLETE"
        completed = true
      }
      return { message: toView(message), completed }
    },
    async findAwaiting(sha256) {
      return [...messages.values()].flatMap((message) =>
        message.attachments
          .filter((attachment) => attachment.sha256 === sha256 && attachment.state === "AWAITING_UPLOAD")
          .map((attachment) => ({ id: attachment.id, messageId: message.id, fileName: attachment.fileName, size: attachment.size })),
      )
    },
    async settleBlob({ blob, stored, rejected }) {
      const completed: string[] = []
      if (blob && !blobs.has(blob.sha256)) blobs.set(blob.sha256, blob)
      for (const message of messages.values()) {
        for (const attachment of message.attachments) {
          const ok = stored.find((item) => item.id === attachment.id)
          const bad = rejected.find((item) => item.id === attachment.id)
          if (ok) Object.assign(attachment, { state: "STORED", detectedType: ok.detectedType, reason: null })
          if (bad) Object.assign(attachment, { state: "REJECTED", detectedType: bad.detectedType, reason: bad.reason })
        }
        if (message.state === "RECEIVING" && !message.attachments.some((attachment) => attachment.state === "AWAITING_UPLOAD")) {
          message.state = "COMPLETE"
          completed.push(message.id)
        }
      }
      return completed
    },
    async upsertHeartbeat(record) {
      heartbeats.set(record.connectorId, record)
    },
    async upsertErrors(records) {
      for (const record of records) errors.set(`${record.connectorId}\u0000${record.key}`, record)
    },
  }

  return { repo, sources, messages, origins, blobs, heartbeats, errors }
}

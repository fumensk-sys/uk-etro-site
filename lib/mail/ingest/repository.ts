// Хранилище приёма писем. Реализации: Prisma (production.ts) и в памяти (тесты).

export type AttachmentState = "AWAITING_UPLOAD" | "STORED" | "QUARANTINED" | "REJECTED"
export type MessageState = "RECEIVING" | "COMPLETE"
export type ScanStatus = "CLEAN" | "INFECTED" | "ERROR" | "NOT_SCANNED"

export type MessageAttachmentView = {
  id: string
  partKey: string
  fileName: string
  contentId: string | null
  scanStatus: ScanStatus
  state: AttachmentState
  reason: string | null
  sha256: string
  size: number
}

export type MessageView = {
  id: string
  state: MessageState
  attachments: MessageAttachmentView[]
}

export type AttachmentRepairUpdate = {
  id: string
  detectedType: string | null
  size: number
  sha256: string
  scanStatus: ScanStatus
  scanEngine: string | null
  scanSignature: string | null
  scannedAt: Date | null
  state: AttachmentState
  reason: string | null
}

export type OriginInput = {
  sourceId: string
  itemKey: string
  folder: string | null
  itemReceivedAt: Date | null
  rawSha256: string
  rawSize: number
  connectorId: string
}

export type NewAttachment = {
  partKey: string
  fileName: string
  declaredType: string
  detectedType: string | null
  size: number
  sha256: string
  contentId: string | null
  inline: boolean
  scanStatus: ScanStatus
  scanEngine: string | null
  scanSignature: string | null
  scannedAt: Date | null
  state: AttachmentState
  reason: string | null
}

export type NewMessage = {
  dedupKey: string
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  sentAt: Date | null
  subject: string
  fromAddress: string
  fromName: string | null
  direction: "INBOUND" | "OUTBOUND" | "INTERNAL" | "UNKNOWN"
  text: string
  htmlSanitized: string | null
  externalImagesBlocked: boolean
  messageIdConflict: boolean
  state: MessageState
  participants: Array<{ role: "FROM" | "TO" | "CC" | "REPLY_TO"; address: string; name: string | null; position: number }>
  attachments: NewAttachment[]
}

export type AwaitingAttachment = { id: string; messageId: string; fileName: string; size: number }

export type HeartbeatRecord = {
  connectorId: string
  version: string
  status: "OK" | "DEGRADED" | "STOPPING"
  startedAt: Date
  sentAt: Date
  lastSuccessAt: Date | null
  queuePending: number
  queueUncertain: number
  queueFailed: number
  queueQuarantined: number
  sources: unknown
  receivedAt: Date
}

export type ErrorRecord = {
  connectorId: string
  key: string
  stage: "FETCH" | "PARSE" | "SCAN" | "SEND" | "FILE" | "CONFIG"
  code: string
  message: string
  sourceKey: string | null
  itemKey: string | null
  attempts: number
  occurredAt: Date
  resolvedAt: Date | null
}

// Гонка двух одинаковых запросов: вторая вставка нарушает уникальный ключ, сервис повторяет поиск.
export class UniqueConflictError extends Error {
  constructor() {
    super("UNIQUE_CONFLICT")
  }
}

export type IngestRepository = {
  ensureSource(key: string, kind: "EXCHANGE_MAILBOX" | "JOURNAL_DIRECTORY" | "ARCHIVE_IMPORT"): Promise<{ id: string; enabled: boolean }>
  findSource(key: string): Promise<{ id: string; enabled: boolean } | null>
  findByOrigin(sourceId: string, itemKey: string): Promise<MessageView | null>
  findByDedupKey(dedupKey: string): Promise<MessageView | null>
  hasMessageId(messageId: string): Promise<boolean>
  findBlobs(sha256: string[]): Promise<Map<string, { size: number; detectedType: string }>>
  createMessage(message: NewMessage, origin: OriginInput): Promise<MessageView>
  addOrigin(messageId: string, origin: OriginInput): Promise<void>
  repairAttachments(
    messageId: string,
    updates: AttachmentRepairUpdate[],
  ): Promise<{ message: MessageView; completed: boolean }>
  findAwaiting(sha256: string): Promise<AwaitingAttachment[]>
  settleBlob(input: {
    blob: { sha256: string; size: number; detectedType: string; storageKey: string } | null
    stored: Array<{ id: string; detectedType: string }>
    rejected: Array<{ id: string; detectedType: string | null; reason: string }>
  }): Promise<string[] | void>
  upsertHeartbeat(record: HeartbeatRecord): Promise<void>
  upsertErrors(records: ErrorRecord[]): Promise<void>
}

import { z } from "zod"

// Схемы ответов API приёма v1 (docs/CONNECTOR.md, раздел 5). Коннектор принимает только ответы,
// прошедшие проверку, и не берёт из них адреса, пути и команды (п. 3.6.6).
// Те же схемы проверяют примеры docs/ingest-api/*.json в test/contract.test.ts.

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/)

const attachmentState = z.object({
  partKey: z.string(),
  state: z.enum(["AWAITING_UPLOAD", "STORED", "QUARANTINED", "REJECTED"]),
  reason: z.string().nullable(),
}).strict()

const uploads = z.array(z.object({ sha256: sha256Hex, size: z.number().int().nonnegative() }).strict())

export const messageResponseSchema = z.object({
  id: z.string().min(1).max(64),
  state: z.enum(["RECEIVING", "COMPLETE"]),
  duplicate: z.boolean(),
  uploads,
  attachments: z.array(attachmentState),
}).strict()

export const lookupResponseSchema = z.union([
  z.object({ found: z.literal(false) }).strict(),
  z.object({
    found: z.literal(true),
    id: z.string().min(1).max(64),
    state: z.enum(["RECEIVING", "COMPLETE"]),
    uploads,
    attachments: z.array(attachmentState),
  }).strict(),
])

export const blobResponseSchema = z.object({
  sha256: sha256Hex,
  stored: z.boolean(),
  accepted: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
}).strict()

export const heartbeatResponseSchema = z.object({ receivedAt: z.string().datetime({ offset: true }) }).strict()
export const errorsResponseSchema = z.object({ accepted: z.number().int().nonnegative() }).strict()
export const errorResponseSchema = z.object({ error: z.string(), code: z.string(), details: z.unknown().optional() }).strict()

export type MessageResponse = z.infer<typeof messageResponseSchema>
export type LookupResponse = z.infer<typeof lookupResponseSchema>

// Запрос POST /messages — тип, а не схема: коннектор формирует его сам.
export type Address = { address: string; name: string | null }
export type AttachmentPayload = {
  partKey: string
  fileName: string
  contentType: string
  size: number
  sha256: string
  contentId: string | null
  inline: boolean
  scan: { status: "CLEAN" | "INFECTED" | "ERROR" | "NOT_SCANNED"; engine: string | null; signature: string | null; scannedAt: string | null }
  connectorState: "SEND" | "QUARANTINED" | "REJECTED"
  connectorReason: string | null
}
export type MessagePayload = {
  schemaVersion: 1
  connectorId: string
  source: { key: string; kind: "EXCHANGE_MAILBOX" | "JOURNAL_DIRECTORY" | "ARCHIVE_IMPORT" }
  item: { key: string; folder: string | null; receivedAt: string | null; rawSha256: string; rawSize: number }
  message: {
    messageId: string | null
    inReplyTo: string | null
    references: string[]
    date: string | null
    subject: string
    from: Address
    replyTo: Address[]
    to: Address[]
    cc: Address[]
    direction: "INBOUND" | "OUTBOUND" | "INTERNAL" | "UNKNOWN"
    text: string
    html: string | null
    attachments: AttachmentPayload[]
  }
}

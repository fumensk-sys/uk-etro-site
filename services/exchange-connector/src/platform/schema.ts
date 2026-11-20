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

// ===== relay писем платформы (/api/connector/v1/email-outbox/*) =====
// Ответ проверяется строго: лишние поля — отказ всего пакета; коннектор не берёт из ответа ни адреса
// серверов, ни команды, ни пути — только данные письма, которые дополнительно сверяет с конфигурацией.

const emailAddress = z.string().max(254).regex(/^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[^\s@<>()",;:\\]+$/)

export const relayJobSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]{8,40}$/i),
    lease: z.number().int().min(1).max(1000),
    from: emailAddress,
    fromName: z.string().max(200).regex(/^[^\r\n<>"]*$/).nullable(),
    replyTo: emailAddress.nullable(),
    to: z.array(emailAddress).min(1).max(50),
    subject: z.string().max(998).regex(/^[^\r\n]*$/),
    text: z.string().max(5 * 1024 * 1024),
    html: z.string().max(5 * 1024 * 1024).nullable(),
    messageId: z.string().regex(/^<[A-Za-z0-9._-]{1,128}@[A-Za-z0-9.-]{1,253}>$/),
  })
  .strict()

export const relayClaimResponseSchema = z.object({ schemaVersion: z.literal(1), jobs: z.array(relayJobSchema).max(50) }).strict()
export const relayResultResponseSchema = z.object({ schemaVersion: z.literal(1), accepted: z.number().int().min(0), stale: z.number().int().min(0) }).strict()

export type RelayJob = z.infer<typeof relayJobSchema>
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

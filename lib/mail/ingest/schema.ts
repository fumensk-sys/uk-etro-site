import { z } from "zod"

// Контракт API приёма v1: docs/CONNECTOR.md, раздел 5. Примеры — docs/ingest-api/*.json.

export const SCHEMA_VERSION = 1
export const MAX_ATTACHMENTS = 100
export const MAX_TEXT_CHARS = 2_000_000
export const MAX_HTML_CHARS = 5 * 1024 * 1024
export const MAX_ERRORS_PER_REQUEST = 100

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, "sha256 в нижнем регистре")
const isoDate = z.string().datetime({ offset: true })
const key = z.string().regex(/^[a-z0-9._-]{1,64}$/, "латиница в нижнем регистре, цифры, . _ -")
const shortText = (max: number) => z.string().max(max)

export const sourceKindSchema = z.enum(["EXCHANGE_MAILBOX", "JOURNAL_DIRECTORY", "ARCHIVE_IMPORT"])
export const scanStatusSchema = z.enum(["CLEAN", "INFECTED", "ERROR", "NOT_SCANNED"])
export const connectorReasonSchema = z.enum([
  "INFECTED",
  "SCAN_FAILED",
  "NOT_SCANNED",
  "ARCHIVE",
  "ENCRYPTED",
  "TOO_LARGE",
  "TYPE_NOT_ALLOWED",
  "EMPTY",
])

const addressSchema = z.object({
  address: z.string().trim().min(3).max(320).regex(/^[^\s@]+@[^\s@]+$/, "адрес электронной почты"),
  name: shortText(256).nullable().optional(),
})

export const attachmentSchema = z.object({
  partKey: z.string().min(1).max(64),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().min(1).max(255),
  size: z.number().int().nonnegative(),
  sha256: sha256Hex,
  contentId: shortText(998).nullable().optional(),
  inline: z.boolean(),
  scan: z.object({
    status: scanStatusSchema,
    engine: shortText(64).nullable().optional(),
    signature: shortText(256).nullable().optional(),
    scannedAt: isoDate.nullable().optional(),
  }),
  connectorState: z.enum(["SEND", "QUARANTINED", "REJECTED"]),
  connectorReason: connectorReasonSchema.nullable().optional(),
})

export const messageRequestSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  connectorId: key,
  source: z.object({ key, kind: sourceKindSchema }),
  item: z.object({
    key: z.string().min(1).max(512),
    folder: shortText(256).nullable().optional(),
    receivedAt: isoDate.nullable().optional(),
    rawSha256: sha256Hex,
    rawSize: z.number().int().nonnegative(),
  }),
  message: z.object({
    messageId: shortText(998).nullable().optional(),
    inReplyTo: shortText(998).nullable().optional(),
    references: z.array(shortText(998)).max(200).default([]),
    date: isoDate.nullable().optional(),
    subject: shortText(998).default(""),
    from: addressSchema,
    replyTo: z.array(addressSchema).max(100).default([]),
    to: z.array(addressSchema).max(1000).default([]),
    cc: z.array(addressSchema).max(1000).default([]),
    direction: z.enum(["INBOUND", "OUTBOUND", "INTERNAL", "UNKNOWN"]),
    text: z.string().max(MAX_TEXT_CHARS).default(""),
    html: z.string().max(MAX_HTML_CHARS).nullable().optional(),
    attachments: z.array(attachmentSchema).max(MAX_ATTACHMENTS).default([]),
  }),
}).superRefine((value, ctx) => {
  const seen = new Set<string>()
  value.message.attachments.forEach((attachment, index) => {
    if (seen.has(attachment.partKey)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "partKey повторяется", path: ["message", "attachments", index, "partKey"] })
    }
    seen.add(attachment.partKey)
  })
})

export const heartbeatRequestSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  connectorId: key,
  version: z.string().min(1).max(64),
  status: z.enum(["OK", "DEGRADED", "STOPPING"]),
  startedAt: isoDate,
  sentAt: isoDate,
  lastSuccessAt: isoDate.nullable().optional(),
  queue: z.object({
    pending: z.number().int().nonnegative(),
    uncertain: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    quarantined: z.number().int().nonnegative(),
  }),
  sources: z.array(z.object({
    key,
    kind: sourceKindSchema,
    lastSyncAt: isoDate.nullable().optional(),
    lastErrorCode: z.string().max(64).nullable().optional(),
  })).max(50),
})

export const errorsRequestSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  connectorId: key,
  errors: z.array(z.object({
    key: z.string().min(1).max(600),
    stage: z.enum(["FETCH", "PARSE", "SCAN", "SEND", "FILE", "CONFIG"]),
    code: z.string().regex(/^[A-Z0-9_]{1,64}$/),
    message: z.string().max(500),
    sourceKey: key.nullable().optional(),
    itemKey: z.string().max(512).nullable().optional(),
    attempts: z.number().int().nonnegative(),
    occurredAt: isoDate,
    resolvedAt: isoDate.nullable().optional(),
  })).min(1).max(MAX_ERRORS_PER_REQUEST),
})

export const lookupQuerySchema = z.object({
  source: key,
  item: z.string().min(1).max(512),
})

export const sha256ParamSchema = sha256Hex

export type MessageRequest = z.infer<typeof messageRequestSchema>
export type AttachmentInput = z.infer<typeof attachmentSchema>
export type HeartbeatRequest = z.infer<typeof heartbeatRequestSchema>
export type ErrorsRequest = z.infer<typeof errorsRequestSchema>

// Схемы ответов: по ним коннектор проверяет ответы платформы (п. 3.6.6), тесты платформы — свои ответы.
const attachmentStateSchema = z.object({
  partKey: z.string(),
  state: z.enum(["AWAITING_UPLOAD", "STORED", "QUARANTINED", "REJECTED"]),
  reason: z.string().nullable(),
})

export const messageResponseSchema = z.object({
  id: z.string(),
  state: z.enum(["RECEIVING", "COMPLETE"]),
  duplicate: z.boolean(),
  uploads: z.array(z.object({ sha256: sha256Hex, size: z.number().int().nonnegative() })),
  attachments: z.array(attachmentStateSchema),
}).strict()

export const lookupResponseSchema = z.union([
  z.object({ found: z.literal(false) }).strict(),
  z.object({
    found: z.literal(true),
    id: z.string(),
    state: z.enum(["RECEIVING", "COMPLETE"]),
    uploads: z.array(z.object({ sha256: sha256Hex, size: z.number().int().nonnegative() })),
    attachments: z.array(attachmentStateSchema),
  }).strict(),
])

export const blobResponseSchema = z.object({
  sha256: sha256Hex,
  stored: z.boolean(),
  accepted: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
}).strict()

export const heartbeatResponseSchema = z.object({ receivedAt: isoDate }).strict()
export const errorsResponseSchema = z.object({ accepted: z.number().int().nonnegative() }).strict()
export const errorResponseSchema = z.object({
  error: z.string(),
  code: z.string(),
  details: z.unknown().optional(),
}).strict()

export type MessageResponse = z.infer<typeof messageResponseSchema>
export type LookupResponse = z.infer<typeof lookupResponseSchema>

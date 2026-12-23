import { decideAttachment, detectType, expectedTypeFor, MAX_ATTACHMENT_BYTES } from "./attachment-policy"
import type { BlobStore } from "./blob-store"
import { ingestError, ingestJson, readJson, validationError } from "./http"
import { contentFingerprint, normalizeAddress, normalizeMessageId, normalizeSubject } from "./normalize"
import {
  UniqueConflictError,
  type IngestRepository,
  type MessageView,
  type NewAttachment,
  type OriginInput,
} from "./repository"
import { sanitizeMailHtml } from "./sanitize"
import { ownDomains } from "../read/matching"
import { classifyMailDirection, DEFAULT_MAILBOX_TAGS, type MailboxTagConfig } from "../service-mailboxes"
import {
  errorsRequestSchema,
  heartbeatRequestSchema,
  lookupQuerySchema,
  messageRequestSchema,
  sha256ParamSchema,
  type LookupResponse,
  type MessageRequest,
  type MessageResponse,
} from "./schema"

// Обработчики API приёма v1 (docs/CONNECTOR.md, раздел 5). Авторизацию, флаг и лимиты
// делает withMachine; здесь — проверка схемы, дедупликация и решения по вложениям.

type Ctx<P> = { request: Request; params: P }

export function createIngestHandlers(deps: {
  repo: IngestRepository
  blobs: BlobStore
  now?: () => Date
  loadMailboxTags?: () => Promise<readonly MailboxTagConfig[]>
  loadUkStaffEmails?: () => Promise<ReadonlySet<string>>
  onMessageComplete?: (messageId: string) => Promise<void>
}) {
  const now = deps.now ?? (() => new Date())

  function view(message: MessageView) {
    const uploads = new Map<string, number>()
    for (const attachment of message.attachments) {
      if (attachment.state === "AWAITING_UPLOAD") uploads.set(attachment.sha256, attachment.size)
    }
    return {
      id: message.id,
      state: message.state,
      uploads: [...uploads].map(([sha256, size]) => ({ sha256, size })),
      attachments: message.attachments.map(({ partKey, state, reason }) => ({ partKey, state, reason })),
    }
  }

  function messageResponse(message: MessageView, duplicate: boolean, status: number): Response {
    const body: MessageResponse = { ...view(message), duplicate }
    return ingestJson(body, status)
  }

  function originFrom(input: MessageRequest, sourceId: string): OriginInput {
    return {
      sourceId,
      itemKey: input.item.key,
      folder: input.item.folder ?? null,
      itemReceivedAt: input.item.receivedAt ? new Date(input.item.receivedAt) : null,
      rawSha256: input.item.rawSha256,
      rawSize: input.item.rawSize,
      connectorId: input.connectorId,
    }
  }

  async function acceptMessage(input: MessageRequest, sourceId: string): Promise<Response> {
    const origin = originFrom(input, sourceId)
    const known = await deps.repo.findByOrigin(sourceId, input.item.key)
    if (known) return messageResponse(known, true, 200)

    const message = input.message
    const messageId = normalizeMessageId(message.messageId)
    const fingerprint = contentFingerprint({
      messageId,
      date: message.date ?? null,
      from: message.from.address,
      subject: message.subject,
      attachmentSha256: message.attachments.map((attachment) => attachment.sha256),
    })
    const dedupKey = `fp:${fingerprint}`
    const sameContent = await deps.repo.findByDedupKey(dedupKey)
    if (sameContent) {
      await deps.repo.addOrigin(sameContent.id, origin)
      return messageResponse(sameContent, true, 200)
    }

    const blobs = await deps.repo.findBlobs(message.attachments.map((attachment) => attachment.sha256))
    const attachments: NewAttachment[] = message.attachments.map((attachment) => {
      const decision = decideAttachment(attachment)
      let state: NewAttachment["state"]
      let reason: string | null = null
      let detectedType: string | null = null
      if (decision.state !== "UPLOAD") {
        state = decision.state
        reason = decision.reason
      } else {
        const blob = blobs.get(attachment.sha256)
        if (!blob) {
          state = "AWAITING_UPLOAD"
        } else if (blob.size !== attachment.size) {
          state = "REJECTED"
          reason = "SIZE_MISMATCH"
        } else {
          detectedType = blob.detectedType
          const matches = expectedTypeFor(attachment.fileName) === blob.detectedType
          state = matches ? "STORED" : "REJECTED"
          reason = matches ? null : "TYPE_MISMATCH"
        }
      }
      return {
        partKey: attachment.partKey,
        fileName: attachment.fileName,
        declaredType: attachment.contentType,
        detectedType,
        size: attachment.size,
        sha256: attachment.sha256,
        contentId: attachment.contentId ?? null,
        inline: attachment.inline,
        scanStatus: attachment.scan.status,
        scanEngine: attachment.scan.engine ?? null,
        scanSignature: attachment.scan.signature ?? null,
        scannedAt: attachment.scan.scannedAt ? new Date(attachment.scan.scannedAt) : null,
        state,
        reason,
      }
    })

    const sanitized = message.html ? sanitizeMailHtml(message.html) : null
    const participants = [
      { role: "FROM" as const, list: [message.from] },
      { role: "TO" as const, list: message.to },
      { role: "CC" as const, list: message.cc },
      { role: "REPLY_TO" as const, list: message.replyTo },
    ].flatMap(({ role, list }) =>
      list.map((address, position) => ({ role, address: normalizeAddress(address.address), name: address.name?.trim() || null, position })),
    )

    const normalizedFrom = normalizeAddress(message.from.address)
    const normalizedRecipients = [...message.to, ...message.cc].map((entry) => normalizeAddress(entry.address))
    const [mailboxTags, ukStaffEmails] = await Promise.all([
      deps.loadMailboxTags ? deps.loadMailboxTags() : Promise.resolve(DEFAULT_MAILBOX_TAGS),
      deps.loadUkStaffEmails ? deps.loadUkStaffEmails() : Promise.resolve(undefined),
    ])
    const direction = classifyMailDirection({
      fromAddress: normalizedFrom,
      recipients: normalizedRecipients,
      ownDomains: ownDomains(),
      declaredDirection: message.direction,
      mailboxTags,
      ukStaffEmails,
    })

    const created = await deps.repo.createMessage(
      {
        dedupKey,
        messageId,
        inReplyTo: normalizeMessageId(message.inReplyTo),
        references: message.references.map(normalizeMessageId).filter((value): value is string => value !== null),
        sentAt: message.date ? new Date(message.date) : null,
        subject: normalizeSubject(message.subject),
        fromAddress: normalizedFrom,
        fromName: message.from.name?.trim() || null,
        direction,
        text: message.text,
        htmlSanitized: sanitized?.html ?? null,
        externalImagesBlocked: sanitized?.externalImagesBlocked ?? false,
        messageIdConflict: messageId !== null && (await deps.repo.hasMessageId(messageId)),
        state: attachments.some((attachment) => attachment.state === "AWAITING_UPLOAD") ? "RECEIVING" : "COMPLETE",
        participants,
        attachments,
      },
      origin,
    )
    if (created.state === "COMPLETE" && deps.onMessageComplete) {
      await deps.onMessageComplete(created.id)
    }
    return messageResponse(created, false, 201)
  }

  async function postMessage({ request }: Ctx<Record<string, never>>): Promise<Response> {
    const body = await readJson(request)
    if (!body.ok) return body.response
    const parsed = messageRequestSchema.safeParse(body.value)
    if (!parsed.success) return validationError(parsed.error.issues)
    const source = await deps.repo.ensureSource(parsed.data.source.key, parsed.data.source.kind)
    if (!source.enabled) return ingestError(403, "SOURCE_DISABLED", "Источник отключён на платформе.")
    try {
      return await acceptMessage(parsed.data, source.id)
    } catch (error) {
      if (!(error instanceof UniqueConflictError)) throw error
      // Параллельный запрос успел создать то же письмо: повторный проход вернёт его как дубликат.
      return acceptMessage(parsed.data, source.id)
    }
  }

  async function lookupMessage({ request }: Ctx<Record<string, never>>): Promise<Response> {
    const query = new URL(request.url).searchParams
    const parsed = lookupQuerySchema.safeParse({ source: query.get("source"), item: query.get("item") })
    if (!parsed.success) return validationError(parsed.error.issues)
    const source = await deps.repo.findSource(parsed.data.source)
    const message = source ? await deps.repo.findByOrigin(source.id, parsed.data.item) : null
    const body: LookupResponse = message ? { found: true, ...view(message) } : { found: false }
    return ingestJson(body)
  }

  async function putBlob({ request, params }: Ctx<{ sha256: string }>): Promise<Response> {
    const sha = sha256ParamSchema.safeParse(params.sha256)
    if (!sha.success) return validationError(sha.error.issues.map((issue) => ({ ...issue, path: ["sha256"] })))
    const sha256 = sha.data

    const awaiting = await deps.repo.findAwaiting(sha256)
    const existing = (await deps.repo.findBlobs([sha256])).get(sha256)
    if (existing) {
      // Файл уже хранится: повтор безопасен, ждущие вложения закрываем без новой записи.
      const result = settle(awaiting, existing.detectedType, existing.size)
      const completed = await deps.repo.settleBlob({ blob: null, ...result })
      if (deps.onMessageComplete && Array.isArray(completed)) {
        for (const id of completed) await deps.onMessageComplete(id)
      }
      return ingestJson({ sha256, stored: true, accepted: result.stored.length, rejected: result.rejected.length })
    }
    if (awaiting.length === 0) return ingestError(409, "BLOB_NOT_EXPECTED", "Платформа не ждёт это содержимое.")
    if (!request.body) return ingestError(400, "SIZE_MISMATCH", "Пустое тело запроса.")

    const expectedSize = awaiting[0].size
    const length = request.headers.get("content-length")
    if (length !== null && Number(length) !== expectedSize) {
      return ingestError(400, "SIZE_MISMATCH", "Размер не совпадает с заявленным.")
    }
    const written = await deps.blobs.write(request.body, Math.min(expectedSize, MAX_ATTACHMENT_BYTES))
    if (written.overflow || written.size !== expectedSize) {
      await deps.blobs.discard(written.tempPath)
      return ingestError(400, "SIZE_MISMATCH", "Размер не совпадает с заявленным.")
    }
    if (written.sha256 !== sha256) {
      await deps.blobs.discard(written.tempPath)
      return ingestError(400, "SHA256_MISMATCH", "Контрольная сумма не совпадает.")
    }

    const detectedType = detectType(written.head)
    const result = settle(awaiting, detectedType, written.size)
    let completed: string[] | void
    if (result.stored.length > 0 && detectedType) {
      const storageKey = await deps.blobs.commit(written.tempPath, sha256)
      completed = await deps.repo.settleBlob({ blob: { sha256, size: written.size, detectedType, storageKey }, ...result })
    } else {
      await deps.blobs.discard(written.tempPath)
      completed = await deps.repo.settleBlob({ blob: null, ...result })
    }
    if (deps.onMessageComplete && Array.isArray(completed)) {
      for (const id of completed) await deps.onMessageComplete(id)
    }
    return ingestJson({ sha256, stored: result.stored.length > 0, accepted: result.stored.length, rejected: result.rejected.length })
  }

  function settle(awaiting: Array<{ id: string; fileName: string; size: number }>, detectedType: string | null, size: number) {
    const stored: Array<{ id: string; detectedType: string }> = []
    const rejected: Array<{ id: string; detectedType: string | null; reason: string }> = []
    for (const attachment of awaiting) {
      const expected = expectedTypeFor(attachment.fileName)
      if (attachment.size !== size) rejected.push({ id: attachment.id, detectedType, reason: "SIZE_MISMATCH" })
      else if (!expected) rejected.push({ id: attachment.id, detectedType, reason: "TYPE_NOT_ALLOWED" })
      else if (expected !== detectedType || !detectedType) rejected.push({ id: attachment.id, detectedType, reason: "TYPE_MISMATCH" })
      else stored.push({ id: attachment.id, detectedType })
    }
    return { stored, rejected }
  }

  async function postHeartbeat({ request }: Ctx<Record<string, never>>): Promise<Response> {
    const body = await readJson(request)
    if (!body.ok) return body.response
    const parsed = heartbeatRequestSchema.safeParse(body.value)
    if (!parsed.success) return validationError(parsed.error.issues)
    const input = parsed.data
    const receivedAt = now()
    await deps.repo.upsertHeartbeat({
      connectorId: input.connectorId,
      version: input.version,
      status: input.status,
      startedAt: new Date(input.startedAt),
      sentAt: new Date(input.sentAt),
      lastSuccessAt: input.lastSuccessAt ? new Date(input.lastSuccessAt) : null,
      queuePending: input.queue.pending,
      queueUncertain: input.queue.uncertain,
      queueFailed: input.queue.failed,
      queueQuarantined: input.queue.quarantined,
      sources: input.sources,
      receivedAt,
    })
    return ingestJson({ receivedAt: receivedAt.toISOString() })
  }

  async function postErrors({ request }: Ctx<Record<string, never>>): Promise<Response> {
    const body = await readJson(request)
    if (!body.ok) return body.response
    const parsed = errorsRequestSchema.safeParse(body.value)
    if (!parsed.success) return validationError(parsed.error.issues)
    const records = parsed.data.errors.map((error) => ({
      connectorId: parsed.data.connectorId,
      key: error.key,
      stage: error.stage,
      code: error.code,
      message: error.message,
      sourceKey: error.sourceKey ?? null,
      itemKey: error.itemKey ?? null,
      attempts: error.attempts,
      occurredAt: new Date(error.occurredAt),
      resolvedAt: error.resolvedAt ? new Date(error.resolvedAt) : null,
    }))
    await deps.repo.upsertErrors(records)
    return ingestJson({ accepted: records.length })
  }

  return { postMessage, lookupMessage, putBlob, postHeartbeat, postErrors }
}

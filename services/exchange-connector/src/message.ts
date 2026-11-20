import { createHash } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { simpleParser, type AddressObject, type Attachment } from "mailparser"
import type { AttachmentPayload, Address, MessagePayload } from "./platform/schema.js"
import { sanitizeMailHtml } from "./sanitize.js"
import type { Scanner } from "./scan.js"

// Разбор исходного письма и решение коннектора по вложениям (docs/CONNECTOR.md, разделы 3 и 5.2).

export type ParsedMessage = { payload: MessagePayload; contents: Map<string, Buffer> }

export type BuildOptions = {
  connectorId: string
  source: MessagePayload["source"]
  item: { key: string; folder: string | null; receivedAt: string | null }
  internalDomains: string[]
  excludedAddresses: string[]
  maxAttachmentBytes: number
  scanner: Scanner
  quarantineDir: string
  onQuarantine?: (entry: { sha256: string; fileName: string; signature: string | null }) => void
  allowCidImages?: boolean
}

const ARCHIVE = /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|arj|cab|lzh|z)$/i
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex")

function addresses(value: AddressObject | AddressObject[] | undefined, excluded: Set<string>): Address[] {
  const list = value === undefined ? [] : Array.isArray(value) ? value : [value]
  const result: Address[] = []
  for (const group of list) {
    for (const entry of group.value) {
      // Группы адресов (RFC 5322) раскрываем; пустые адреса пропускаем.
      const members = entry.group ?? [entry]
      for (const member of members) {
        const address = member.address?.trim().toLowerCase()
        if (!address || excluded.has(address)) continue
        result.push({ address, name: member.name?.trim() || null })
      }
    }
  }
  return result
}

function domainOf(address: string): string {
  return address.slice(address.lastIndexOf("@") + 1).toLowerCase()
}

export function directionOf(from: string | null, recipients: string[], internalDomains: string[]): MessagePayload["message"]["direction"] {
  if (!from) return "UNKNOWN"
  const internal = new Set(internalDomains.map((domain) => domain.toLowerCase()))
  const fromInternal = internal.has(domainOf(from))
  if (!fromInternal) return "INBOUND"
  return recipients.length > 0 && recipients.every((address) => internal.has(domainOf(address))) ? "INTERNAL" : "OUTBOUND"
}

function references(value: string | string[] | undefined): string[] {
  if (!value) return []
  const list = Array.isArray(value) ? value : value.split(/\s+/)
  return list.map((item) => item.trim()).filter(Boolean).slice(0, 200)
}

async function decide(attachment: Attachment, partKey: string, options: BuildOptions): Promise<{ payload: AttachmentPayload; content: Buffer }> {
  const content = attachment.content
  const fileName = (attachment.filename?.trim() || `attachment-${partKey}.bin`).slice(0, 255)
  const hash = sha256(content)
  const base = {
    partKey,
    fileName,
    contentType: attachment.contentType || "application/octet-stream",
    size: content.length,
    sha256: hash,
    contentId: attachment.cid ?? null,
    inline: attachment.contentDisposition === "inline",
  }
  const notScanned = { status: "NOT_SCANNED" as const, engine: null, signature: null, scannedAt: null }
  if (content.length === 0) return { content, payload: { ...base, scan: notScanned, connectorState: "REJECTED", connectorReason: "EMPTY" } }
  if (content.length > options.maxAttachmentBytes) return { content, payload: { ...base, scan: notScanned, connectorState: "REJECTED", connectorReason: "TOO_LARGE" } }
  if (ARCHIVE.test(fileName)) return { content, payload: { ...base, scan: notScanned, connectorState: "REJECTED", connectorReason: "ARCHIVE" } }

  const scan = await options.scanner(content, fileName)
  if (scan.status === "INFECTED") {
    // Заражённый файл остаётся на VM в карантине, на платформу уходят только метаданные.
    await mkdir(options.quarantineDir, { recursive: true, mode: 0o700 })
    await writeFile(path.join(options.quarantineDir, hash), content, { mode: 0o600 })
    options.onQuarantine?.({ sha256: hash, fileName, signature: scan.signature })
    return { content, payload: { ...base, scan, connectorState: "QUARANTINED", connectorReason: "INFECTED" } }
  }
  if (scan.status === "ERROR") return { content, payload: { ...base, scan, connectorState: "REJECTED", connectorReason: "SCAN_FAILED" } }
  if (scan.status === "NOT_SCANNED") return { content, payload: { ...base, scan, connectorState: "REJECTED", connectorReason: "NOT_SCANNED" } }
  return { content, payload: { ...base, scan, connectorState: "SEND", connectorReason: null } }
}

export async function buildMessage(mime: Buffer, options: BuildOptions): Promise<ParsedMessage> {
  const parsed = await simpleParser(mime, { skipHtmlToText: true, skipTextToHtml: true, skipTextLinks: true, skipImageLinks: true })
  const excluded = new Set(options.excludedAddresses.map((address) => address.trim().toLowerCase()))
  const from = addresses(parsed.from, new Set())[0] ?? null
  const to = addresses(parsed.to, excluded)
  const cc = addresses(parsed.cc, excluded)
  const replyTo = addresses(parsed.replyTo, excluded)

  const contents = new Map<string, Buffer>()
  const attachments: AttachmentPayload[] = []
  for (const [index, attachment] of parsed.attachments.slice(0, 100).entries()) {
    const decided = await decide(attachment, String(index + 1), options)
    attachments.push(decided.payload)
    if (decided.payload.connectorState === "SEND") contents.set(decided.payload.sha256, decided.content)
  }

  const payload: MessagePayload = {
    schemaVersion: 1,
    connectorId: options.connectorId,
    source: options.source,
    item: { key: options.item.key, folder: options.item.folder, receivedAt: options.item.receivedAt, rawSha256: sha256(mime), rawSize: mime.length },
    message: {
      messageId: parsed.messageId ?? null,
      inReplyTo: parsed.inReplyTo ?? null,
      references: references(parsed.references),
      date: parsed.date && !Number.isNaN(parsed.date.getTime()) ? parsed.date.toISOString() : null,
      subject: (parsed.subject ?? "").slice(0, 998),
      from: from ?? { address: "unknown@invalid", name: null },
      replyTo,
      to,
      cc,
      direction: directionOf(from?.address ?? null, [...to, ...cc].map((entry) => entry.address), options.internalDomains),
      text: (parsed.text ?? "").slice(0, 2_000_000),
      // Очистка до выхода из LAN; исходник письма остаётся в Exchange (п. 3.6.9).
      html: typeof parsed.html === "string" ? sanitizeMailHtml(parsed.html, { allowCidImages: options.allowCidImages }).html : null,
      attachments,
    },
  }
  return { payload, contents }
}

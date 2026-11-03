import type { AttachmentInput } from "./schema"

// Решение платформы по вложению (docs/CONNECTOR.md, раздел 5.2). Коннектор мог пометить вложение SEND,
// но платформа всё равно отклоняет архивы, неразрешённые типы, превышение лимита и непроверенное.

export const MAX_ATTACHMENT_BYTES = 45 * 1024 * 1024

export type DetectedType = "pdf" | "jpeg" | "png" | "ooxml" | "ole"

const ALLOWED_EXTENSIONS: Record<string, DetectedType> = {
  pdf: "pdf",
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  docx: "ooxml",
  xlsx: "ooxml",
  pptx: "ooxml",
  doc: "ole",
  xls: "ole",
}

const ARCHIVE_EXTENSIONS = new Set(["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "arj", "cab", "lzh", "z"])

export function extensionOf(fileName: string): string {
  const base = fileName.trim().toLowerCase()
  const dot = base.lastIndexOf(".")
  return dot >= 0 ? base.slice(dot + 1) : ""
}

export function expectedTypeFor(fileName: string): DetectedType | null {
  return ALLOWED_EXTENSIONS[extensionOf(fileName)] ?? null
}

export function detectType(head: Uint8Array): DetectedType | null {
  const starts = (bytes: number[]) => bytes.every((byte, index) => head[index] === byte)
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf"
  if (starts([0xff, 0xd8, 0xff])) return "jpeg"
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png"
  if (starts([0x50, 0x4b, 0x03, 0x04])) return "ooxml"
  if (starts([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "ole"
  return null
}

export type AttachmentDecision =
  | { state: "UPLOAD" }
  | { state: "QUARANTINED" | "REJECTED"; reason: string }

export function decideAttachment(attachment: AttachmentInput): AttachmentDecision {
  if (attachment.connectorState === "QUARANTINED" || attachment.scan.status === "INFECTED") {
    return { state: "QUARANTINED", reason: "INFECTED" }
  }
  if (attachment.connectorState === "REJECTED") {
    return { state: "REJECTED", reason: attachment.connectorReason ?? "REJECTED_BY_CONNECTOR" }
  }
  if (attachment.size === 0) return { state: "REJECTED", reason: "EMPTY" }
  if (attachment.size > MAX_ATTACHMENT_BYTES) return { state: "REJECTED", reason: "TOO_LARGE" }
  if (ARCHIVE_EXTENSIONS.has(extensionOf(attachment.fileName))) return { state: "REJECTED", reason: "ARCHIVE" }
  if (!expectedTypeFor(attachment.fileName)) return { state: "REJECTED", reason: "TYPE_NOT_ALLOWED" }
  if (attachment.scan.status === "ERROR") return { state: "REJECTED", reason: "SCAN_FAILED" }
  if (attachment.scan.status !== "CLEAN") return { state: "REJECTED", reason: "NOT_SCANNED" }
  return { state: "UPLOAD" }
}

import { MIME, type DetectedMime } from "./signature"

// Что принимает модуль и сколько (контракт платформы, раздел 6). Не больше 30 МБ на файл:
// тело запроса через proxy.ts ограничено 32 МБ (next.config.mjs).
export type FilePolicy = Readonly<{ name: string; mimes: readonly DetectedMime[]; maxBytes: number }>

const MB = 1024 * 1024
const IMAGES = [MIME.jpeg, MIME.png, MIME.webp] as const
const DOCUMENTS = [MIME.pdf, MIME.docx, MIME.xlsx] as const

export const FILE_POLICIES = {
  images: { name: "images", mimes: IMAGES, maxBytes: 15 * MB },
  documents: { name: "documents", mimes: DOCUMENTS, maxBytes: 30 * MB },
  imagesAndDocuments: { name: "imagesAndDocuments", mimes: [...IMAGES, ...DOCUMENTS], maxBytes: 30 * MB },
} as const satisfies Record<string, FilePolicy>

export const MAX_STORED_FILE_BYTES = 30 * MB

export function describePolicy(policy: FilePolicy): string {
  const names: Record<string, string> = {
    [MIME.jpeg]: "JPEG",
    [MIME.png]: "PNG",
    [MIME.webp]: "WebP",
    [MIME.pdf]: "PDF",
    [MIME.docx]: "DOCX",
    [MIME.xlsx]: "XLSX",
  }
  return policy.mimes.map((mime) => names[mime]).join(", ")
}

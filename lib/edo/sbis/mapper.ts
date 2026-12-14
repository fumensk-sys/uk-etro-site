import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises"
import path from "node:path"
import { Prisma, type PrismaClient } from "@prisma/client"
import { getUploadsDirectory } from "@/lib/file-storage"
import type {
  EdoDirectionValue,
  EdoDocumentStatusValue,
  EdoDocumentTypeValue,
  SbisDocument,
  SbisParty,
  SbisState,
} from "./types"

export const MAX_EDO_ATTACHMENT_BYTES = 25 * 1024 * 1024 // 25 МБ

const SAFE_EXTENSIONS = new Set([
  ".pdf",
  ".xml",
  ".sig",
  ".p7s",
  ".docx",
  ".doc",
  ".xlsx",
  ".xls",
  ".csv",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".txt",
  ".zip",
])

const MIME_TO_EXT: Record<string, string> = {
  "application/pdf": ".pdf",
  "application/xml": ".xml",
  "text/xml": ".xml",
  "application/pkcs7-signature": ".sig",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-excel": ".xls",
  "text/csv": ".csv",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "text/plain": ".txt",
  "application/zip": ".zip",
}

export class EdoStorageError extends Error {
  constructor(
    message: string,
    readonly code: "PATH_TRAVERSAL" | "FILE_EMPTY" | "FILE_TOO_LARGE" | "NOT_FOUND" = "PATH_TRAVERSAL",
  ) {
    super(message)
    this.name = "EdoStorageError"
  }
}

export function getEdoStorageRoot(): string {
  return path.resolve(getUploadsDirectory(), "edo")
}

/**
 * Жёсткая проверка storageKey на path traversal.
 * Разрешены только относительные POSIX-пути без «..», без обратных слэшей и без ведущего «/».
 */
export function resolveEdoStoragePath(storageKey: string, rootDir: string = getEdoStorageRoot()): string {
  if (typeof storageKey !== "string" || storageKey.trim() === "") {
    throw new EdoStorageError("Пустой путь к файлу ЭДО.", "PATH_TRAVERSAL")
  }
  if (storageKey.includes("\0") || storageKey.includes("\\")) {
    throw new EdoStorageError("Недопустимые символы в пути файла ЭДО.", "PATH_TRAVERSAL")
  }
  if (storageKey.startsWith("/") || /^[a-zA-Z]:/.test(storageKey)) {
    throw new EdoStorageError("Абсолютный путь в storageKey запрещён.", "PATH_TRAVERSAL")
  }
  const segments = storageKey.split("/")
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new EdoStorageError("Попытка выхода за пределы каталога ЭДО.", "PATH_TRAVERSAL")
  }

  const root = path.resolve(rootDir)
  const resolved = path.resolve(root, ...segments)
  const relative = path.relative(root, resolved)
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new EdoStorageError("Попытка выхода за пределы каталога ЭДО.", "PATH_TRAVERSAL")
  }
  return resolved
}

function chooseSafeExtension(fileName: string, mimeType: string): string {
  const fromName = path.extname(path.basename(fileName)).toLowerCase()
  if (SAFE_EXTENSIONS.has(fromName)) return fromName
  const normalizedMime = mimeType.split(";")[0]!.trim().toLowerCase()
  return MIME_TO_EXT[normalizedMime] ?? ".bin"
}

export function sanitizeAttachmentFileName(rawName: string, fallback = "document.pdf"): string {
  const base = path.basename(rawName.replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f]/g, "").trim()
  if (!base || base === "." || base === "..") return fallback
  return base.slice(0, 180)
}

/**
 * Сохраняет вложение СБИС строго локально в `UPLOAD_DIR/edo/<ГГГГ-ММ>/...` (152-ФЗ).
 * Возвращает относительный `storageKey`, `sha256` и фактический размер `sizeBytes`.
 */
export async function saveEdoAttachmentBytes(input: {
  bytes: Buffer | Uint8Array
  fileName: string
  mimeType: string
  rootDir?: string
  maxBytes?: number
  now?: Date
}): Promise<{ storageKey: string; sha256: string; sizeBytes: number; fileName: string }> {
  const maxBytes = input.maxBytes ?? MAX_EDO_ATTACHMENT_BYTES
  const sizeBytes = input.bytes.byteLength
  if (sizeBytes === 0) {
    throw new EdoStorageError("Файл вложения пустой.", "FILE_EMPTY")
  }
  if (sizeBytes > maxBytes) {
    throw new EdoStorageError(
      `Файл вложения превышает допустимый лимит (${Math.round(maxBytes / (1024 * 1024))} МБ).`,
      "FILE_TOO_LARGE",
    )
  }

  const sha256 = createHash("sha256").update(input.bytes).digest("hex")
  const cleanName = sanitizeAttachmentFileName(input.fileName)
  const ext = chooseSafeExtension(cleanName, input.mimeType)
  const date = input.now ?? new Date()
  const monthDir = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
  const storageKey = `${monthDir}/${sha256.slice(0, 16)}-${randomUUID()}${ext}`

  const root = path.resolve(input.rootDir ?? getEdoStorageRoot())
  const fullPath = resolveEdoStoragePath(storageKey, root)
  await mkdir(path.dirname(fullPath), { recursive: true })
  await writeFile(fullPath, input.bytes)

  return { storageKey, sha256, sizeBytes, fileName: cleanName }
}

/**
 * Безопасное чтение файла вложения ЭДО с проверкой path traversal и symlink escape.
 */
export async function readEdoAttachmentBytes(
  storageKey: string,
  rootDir: string = getEdoStorageRoot(),
): Promise<Buffer | null> {
  const root = path.resolve(rootDir)
  const fullPath = resolveEdoStoragePath(storageKey, root)
  try {
    const [realRoot, realFile] = await Promise.all([realpath(root), realpath(fullPath)])
    const rel = path.relative(realRoot, realFile)
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new EdoStorageError("Попытка доступа по символьной ссылке вне каталога ЭДО.", "PATH_TRAVERSAL")
    }
    return await readFile(realFile)
  } catch (error) {
    if (error instanceof EdoStorageError) throw error
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null
    throw error
  }
}

/* ───────────── Маппинг реквизитов, типов, статусов и сумм СБИС ───────────── */

export function mapSbisDirection(doc: Pick<SbisDocument, "Направление" | "Тип">): EdoDirectionValue {
  const rawDir = (doc.Направление ?? "").trim().toLowerCase()
  if (rawDir.includes("вход") || rawDir === "in" || rawDir === "inbound") return "INBOUND"
  if (rawDir.includes("исход") || rawDir === "out" || rawDir === "outbound") return "OUTBOUND"

  const rawType = (doc.Тип ?? "").trim().toLowerCase()
  if (rawType.endsWith("вх")) return "INBOUND"
  if (rawType.endsWith("исх")) return "OUTBOUND"
  return "OUTBOUND"
}

export function mapSbisDocType(
  rawType?: string | null,
  rawSubtype?: string | null,
  rawTitle?: string | null,
): EdoDocumentTypeValue {
  const combined = `${rawType ?? ""} ${rawSubtype ?? ""} ${rawTitle ?? ""}`.toLowerCase()
  if (/корр|ксф|correction/.test(combined)) return "CORRECTION"
  if (/упд|универсальн/.test(combined)) return "UPD"
  if (/акт|act/.test(combined)) return "ACT"
  if (/договор|соглашен|контракт|contract/.test(combined)) return "CONTRACT"
  if (/сч[её]т(?!-?факт)|invoice/.test(combined)) return "INVOICE"
  if (/докотгр/.test(combined)) return "UPD"
  return "OTHER"
}

/**
 * Маппинг официальных кодов состояний ЭДО Saby (`Состояние.Код` + `Состояние.Название`).
 * См. saby.ru/help/integration/api:
 * 0 — редактируется (DRAFT), 1 — есть документ (DELIVERED), 2/3/10/23 — отправлен/в обработке (SENT),
 * 4 — доставлен (DELIVERED), 6 — ошибка (ERROR), 7 — завершено успешно (SIGNED),
 * 9 — завершено с проблемами (CLARIFICATION / REJECTED), 19/20/22/27 — отозван/удалён/аннулирован (CANCELLED).
 */
export function mapSbisStatus(state?: SbisState | null): { status: EdoDocumentStatusValue; rawStatus: string } {
  const code = (state?.Код ?? "").trim()
  const name = (state?.Название ?? "").trim()
  const lowerName = name.toLowerCase()
  const rawStatus = [code ? `Код ${code}` : "", name].filter(Boolean).join(": ")

  switch (code) {
    case "0":
      return { status: "DRAFT", rawStatus }
    case "1":
      return { status: "DELIVERED", rawStatus }
    case "2":
    case "3":
    case "10":
    case "23":
      return { status: "SENT", rawStatus }
    case "4":
      return { status: "DELIVERED", rawStatus }
    case "6":
      return { status: "ERROR", rawStatus }
    case "7":
      return { status: "SIGNED", rawStatus }
    case "9":
      if (/отклон|отказ/.test(lowerName)) return { status: "REJECTED", rawStatus }
      return { status: "CLARIFICATION", rawStatus }
    case "19":
    case "20":
    case "22":
    case "27":
      return { status: "CANCELLED", rawStatus }
    case "40":
      return { status: "SIGNED", rawStatus }
  }

  if (/подпис|завершено успешно|утвержден/.test(lowerName)) return { status: "SIGNED", rawStatus }
  if (/отклон|отказ/.test(lowerName)) return { status: "REJECTED", rawStatus }
  if (/уточн|проблем/.test(lowerName)) return { status: "CLARIFICATION", rawStatus }
  if (/аннулир|удален|отозван/.test(lowerName)) return { status: "CANCELLED", rawStatus }
  if (/ошибк/.test(lowerName)) return { status: "ERROR", rawStatus }
  if (/достав|есть документ|получен/.test(lowerName)) return { status: "DELIVERED", rawStatus }
  if (/отправ|обработк|ожидает/.test(lowerName)) return { status: "SENT", rawStatus }
  if (/редактир|черновик/.test(lowerName)) return { status: "DRAFT", rawStatus }

  return { status: "DRAFT", rawStatus }
}

/**
 * Разбор суммы из ответа СБИС строго через `Prisma.Decimal` (без `float` / `Number`).
 */
export function parseSbisAmount(raw?: string | null): Prisma.Decimal | null {
  if (raw === undefined || raw === null) return null
  const normalized = raw
    .replace(/[\s\u00A0]/g, "")
    .replace(",", ".")
    .trim()
  if (normalized === "") return null
  if (!/^-?\d+(?:\.\d{1,6})?$/.test(normalized)) return null
  try {
    return new Prisma.Decimal(normalized).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  } catch {
    return null
  }
}

/**
 * Разбор даты СБИС (`ДД.ММ.ГГГГ` или `ГГГГ-ММ-ДД`) в UTC Date для поля `@db.Date`.
 */
export function parseSbisDate(raw?: string | null): Date | null {
  if (!raw) return null
  const text = raw.trim()
  const ruMatch = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(text)
  if (ruMatch) {
    const [, dd, mm, yyyy] = ruMatch
    const parsed = new Date(`${yyyy}-${mm}-${dd}T00:00:00.000Z`)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
  if (isoMatch) {
    const [, yyyy, mm, dd] = isoMatch
    const parsed = new Date(`${yyyy}-${mm}-${dd}T00:00:00.000Z`)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  return null
}

export function extractSbisCounterparty(party?: SbisParty | null): {
  inn: string
  kpp: string
  name: string
} {
  if (!party) return { inn: "", kpp: "", name: "" }
  const legal = party.СвЮЛ
  const indiv = party.СвФЛ

  const inn = (legal?.ИНН ?? indiv?.ИНН ?? party.ИНН ?? "").replace(/\D+/g, "")
  const kpp = (legal?.КПП ?? party.КПП ?? "").replace(/\D+/g, "")
  const fio = indiv ? [indiv.Фамилия, indiv.Имя, indiv.Отчество].filter(Boolean).join(" ").trim() : ""
  const name = (legal?.Название ?? party.Название ?? (fio ? `ИП ${fio}` : "")).trim()
  return { inn, kpp, name }
}

export type MappedSbisDocument = {
  externalId: string
  direction: EdoDirectionValue
  docType: EdoDocumentTypeValue
  rawDocType: string
  docNumber: string
  docDate: Date | null
  totalAmount: Prisma.Decimal | null
  currency: string
  status: EdoDocumentStatusValue
  rawStatus: string
  counterpartyInn: string
  counterpartyKpp: string
  counterpartyName: string
  sbisUrl: string | null
  metadata: Prisma.InputJsonObject
}

export function mapSbisDocument(doc: SbisDocument): MappedSbisDocument {
  const direction = mapSbisDirection(doc)
  const rawDocType = [doc.Тип, doc.Подтип].filter(Boolean).join(" / ")
  const docType = mapSbisDocType(doc.Тип, doc.Подтип, doc.Название)
  const { status, rawStatus } = mapSbisStatus(doc.Состояние)
  const party = extractSbisCounterparty(doc.Контрагент)
  const sbisUrlRaw = doc.СсылкаДляНашаОрганизация?.trim() || null
  const sbisUrl = sbisUrlRaw && /^https:\/\//i.test(sbisUrlRaw) ? sbisUrlRaw : null

  return {
    externalId: doc.Идентификатор.trim(),
    direction,
    docType,
    rawDocType,
    docNumber: (doc.Номер ?? "").trim(),
    docDate: parseSbisDate(doc.Дата),
    totalAmount: parseSbisAmount(doc.Сумма),
    currency: (doc.Валюта ?? "RUB").trim().toUpperCase() || "RUB",
    status,
    rawStatus,
    counterpartyInn: party.inn,
    counterpartyKpp: party.kpp,
    counterpartyName: party.name,
    sbisUrl,
    metadata: {
      note: doc.Примечание?.trim() || null,
      subtype: doc.Подтип?.trim() || null,
      stateNote: doc.Состояние?.Примечание?.trim() || null,
      eventsCount: doc.Событие?.length ?? 0,
    },
  }
}

type CounterpartyMatchDb = Pick<PrismaClient, "counterparty">

/**
 * Автоматическое сопоставление документа ЭДО с контрагентом из реестра 1С по ИНН
 * (с уточнением по КПП, если с одним ИНН заведено несколько филиалов/записей).
 */
export async function matchCounterpartyByInnKpp(
  db: CounterpartyMatchDb,
  inn: string,
  kpp?: string | null,
): Promise<string | null> {
  const cleanInn = inn.replace(/\D+/g, "")
  if (!cleanInn) return null
  const cleanKpp = (kpp ?? "").replace(/\D+/g, "")

  const candidates = await db.counterparty.findMany({
    where: { inn: cleanInn },
    select: { id: true, kpp: true, isArchived: true },
    orderBy: [{ isArchived: "asc" }, { createdAt: "asc" }],
  })
  if (candidates.length === 0) return null

  const active = candidates.filter((item) => !item.isArchived)
  const pool = active.length > 0 ? active : candidates

  if (pool.length === 1) {
    const single = pool[0]!
    if (cleanKpp && single.kpp && single.kpp.replace(/\D+/g, "") !== cleanKpp) {
      return null
    }
    return single.id
  }

  if (cleanKpp) {
    const exactKpp = pool.filter((item) => (item.kpp ?? "").replace(/\D+/g, "") === cleanKpp)
    if (exactKpp.length === 1) {
      return exactKpp[0]!.id
    }
  }

  // Несколько контрагентов с тем же ИНН без однозначного КПП — оставляем для ручной привязки.
  return null
}

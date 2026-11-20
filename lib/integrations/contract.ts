/**
 * Единый контракт внешних систем (Этап 2 — точки расширения, Этап 3 — СБИС/УКЭП).
 * Здесь только типы и реестр без реализаций: подключение провайдера ЭДО не потребует ломающих миграций
 * (поля externalSystem/externalId/edoProvider/edoDocumentId/signingStatus уже есть в схеме).
 * Описание и порядок Этапа 3 — docs/ARCHITECTURE_SECURITY_AND_STAGE3.md.
 */
import type { ExternalSystem, SigningStatus } from "@prisma/client"
import { getCapability } from "@/lib/capabilities"

export type { ExternalSystem, SigningStatus }

/** Ссылка на объект во внешней системе; пара (system, externalId) уникальна в ImportEntityMap. */
export type ExternalRef = { system: ExternalSystem; externalId: string }

/** Источник данных (1С: Бухгалтерия, 1С: Документооборот, Exchange): только чтение, идемпотентно по externalId. */
export interface ExternalDataSource<TRecord> {
  readonly system: ExternalSystem
  /** Записи, изменённые после курсора; курсор хранится вызывающей стороной (ImportRun). */
  fetchChanged(input: { cursor: string | null; limit: number; signal?: AbortSignal }): Promise<{ records: TRecord[]; nextCursor: string | null }>
}

export type EdoDocumentKind = "LEASE_CONTRACT" | "LEASE_AMENDMENT" | "ACT" | "INVOICE" | "OTHER"

export type EdoOutgoingDocument = {
  /** id документа платформы + версия — ключ идемпотентности отправки. */
  platformDocumentId: string
  version: number
  kind: EdoDocumentKind
  counterparty: { inn: string; kpp?: string | null; name: string }
  files: Array<{ storedFileId: string; fileName: string; mime: string; sha256: string }>
}

export type EdoStatus = {
  edoDocumentId: string
  status: SigningStatus
  /** Квитанции и подписи (файлы сохраняются в StoredFile после проверки). */
  receipts?: Array<{ fileName: string; mime: string; content: Uint8Array }>
  rejectionReason?: string | null
  changedAt: Date
}

/** Провайдер ЭДО (СБИС на Этапе 3). Ни одна операция не подписывает за пользователя: подпись — на его стороне. */
export interface EdoProvider {
  readonly system: Extract<ExternalSystem, "SBIS">
  send(document: EdoOutgoingDocument, signal?: AbortSignal): Promise<{ edoDocumentId: string; status: SigningStatus }>
  status(edoDocumentId: string, signal?: AbortSignal): Promise<EdoStatus>
  /** Входящие после курсора (для опроса планировщиком). */
  incoming(input: { cursor: string | null; limit: number }, signal?: AbortSignal): Promise<{ items: EdoStatus[]; nextCursor: string | null }>
  revoke(edoDocumentId: string, reason: string, signal?: AbortSignal): Promise<EdoStatus>
}

/** Провайдер ЭДО, если интеграция включена флагом и зарегистрирована. На Этапе 2 — всегда null. */
let registered: EdoProvider | null = null

export function registerEdoProvider(provider: EdoProvider | null): void {
  registered = provider
}

export function getEdoProvider(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): EdoProvider | null {
  if (!getCapability("sbis", env).enabled) return null
  return registered
}

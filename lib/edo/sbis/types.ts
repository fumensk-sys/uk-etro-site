import { z } from "zod"
import type { SbisApiMode } from "./config"

export const EDO_PROVIDER_SBIS = "SBIS" as const

export const EDO_DIRECTIONS = ["INBOUND", "OUTBOUND"] as const
export type EdoDirectionValue = (typeof EDO_DIRECTIONS)[number]

export const EDO_DOCUMENT_TYPES = ["UPD", "ACT", "INVOICE", "CONTRACT", "CORRECTION", "OTHER"] as const
export type EdoDocumentTypeValue = (typeof EDO_DOCUMENT_TYPES)[number]

export const EDO_DOCUMENT_STATUSES = [
  "DRAFT",
  "SENT",
  "DELIVERED",
  "SIGNED",
  "REJECTED",
  "CLARIFICATION",
  "CANCELLED",
  "ERROR",
] as const
export type EdoDocumentStatusValue = (typeof EDO_DOCUMENT_STATUSES)[number]

export const EDO_SYNC_STATUSES = ["IDLE", "RUNNING", "OK", "ERROR"] as const
export type EdoSyncStatusValue = (typeof EDO_SYNC_STATUSES)[number]

export const EDO_DIRECTION_LABELS: Record<EdoDirectionValue, string> = {
  INBOUND: "Входящий",
  OUTBOUND: "Исходящий",
}

export const EDO_DOC_TYPE_LABELS: Record<EdoDocumentTypeValue, string> = {
  UPD: "УПД",
  ACT: "Акт",
  INVOICE: "Счёт",
  CONTRACT: "Договор",
  CORRECTION: "Корректировка",
  OTHER: "Прочий документ",
}

export const EDO_STATUS_LABELS: Record<EdoDocumentStatusValue, string> = {
  DRAFT: "Черновик",
  SENT: "Отправлен",
  DELIVERED: "Доставлен",
  SIGNED: "Подписан",
  REJECTED: "Отклонён",
  CLARIFICATION: "Уточнение",
  CANCELLED: "Аннулирован",
  ERROR: "Ошибка",
}

export const EDO_SYNC_STATUS_LABELS: Record<EdoSyncStatusValue, string> = {
  IDLE: "Ожидает синхронизации",
  RUNNING: "Идёт синхронизация",
  OK: "Синхронизировано",
  ERROR: "Ошибка синхронизации",
}

export const SBIS_MODE_LABELS: Record<SbisApiMode, string> = {
  disabled: "Не настроено",
  mock: "Тестовый режим",
  live: "Подключено к СБИС",
}

/* ───────────── Zod-схемы официального Saby / СБИС API (oauth/service/ и JSON-RPC 2.0) ───────────── */

export const sbisOAuthResponseSchema = z
  .object({
    access_token: z.string().min(1).optional(),
    token: z.string().min(1).optional(),
    sid: z.string().min(1).optional(),
  })
  .refine((value) => Boolean(value.access_token || value.token), {
    message: "Ответ авторизации СБИС не содержит токен доступа.",
  })

export type SbisOAuthResponse = z.infer<typeof sbisOAuthResponseSchema>

export const sbisJsonRpcErrorSchema = z.object({
  code: z.union([z.number(), z.string()]).optional(),
  message: z.string().optional(),
  details: z.string().optional(),
  data: z.unknown().optional(),
})

export type SbisJsonRpcError = z.infer<typeof sbisJsonRpcErrorSchema>

const optionalString = z
  .union([z.string(), z.number(), z.null(), z.undefined()])
  .transform((value) => (value === null || value === undefined ? undefined : String(value)))

export const sbisLegalEntitySchema = z
  .object({
    ИНН: optionalString,
    КПП: optionalString,
    Название: optionalString,
  })
  .passthrough()

export const sbisIndividualSchema = z
  .object({
    ИНН: optionalString,
    Фамилия: optionalString,
    Имя: optionalString,
    Отчество: optionalString,
  })
  .passthrough()

export const sbisPartySchema = z
  .object({
    Идентификатор: optionalString,
    Название: optionalString,
    ИНН: optionalString,
    КПП: optionalString,
    СвЮЛ: sbisLegalEntitySchema.optional().nullable(),
    СвФЛ: sbisIndividualSchema.optional().nullable(),
  })
  .passthrough()

export type SbisParty = z.infer<typeof sbisPartySchema>

export const sbisStateSchema = z
  .object({
    Код: optionalString,
    Название: optionalString,
    Примечание: optionalString,
    НеполнаяОбработка: optionalString,
  })
  .passthrough()

export type SbisState = z.infer<typeof sbisStateSchema>

export const sbisAttachmentFileSchema = z
  .object({
    Имя: optionalString,
    Ссылка: optionalString,
    Хеш: optionalString,
    Размер: z.union([z.number(), z.string()]).optional().nullable(),
  })
  .passthrough()

export const sbisAttachmentSchema = z
  .object({
    Идентификатор: optionalString,
    Название: optionalString,
    Тип: optionalString,
    Подтип: optionalString,
    СсылкаНаPDF: optionalString,
    СсылкаНаHTML: optionalString,
    Удален: optionalString,
    Файл: sbisAttachmentFileSchema.optional().nullable(),
  })
  .passthrough()

export type SbisAttachment = z.infer<typeof sbisAttachmentSchema>

export const sbisEventSchema = z
  .object({
    Идентификатор: optionalString,
    ДатаВремя: optionalString,
    Название: optionalString,
    Вложение: z.array(sbisAttachmentSchema).optional().nullable(),
  })
  .passthrough()

export type SbisEvent = z.infer<typeof sbisEventSchema>

export const sbisDocumentSchema = z
  .object({
    Идентификатор: z.string().min(1),
    Тип: optionalString,
    Подтип: optionalString,
    Название: optionalString,
    Направление: optionalString,
    Номер: optionalString,
    Дата: optionalString,
    Сумма: optionalString,
    Валюта: optionalString,
    Примечание: optionalString,
    СсылкаНаPDF: optionalString,
    СсылкаНаАрхив: optionalString,
    СсылкаДляНашаОрганизация: optionalString,
    СсылкаДляКонтрагент: optionalString,
    Состояние: sbisStateSchema.optional().nullable(),
    Контрагент: sbisPartySchema.optional().nullable(),
    НашаОрганизация: sbisPartySchema.optional().nullable(),
    Вложение: z.array(sbisAttachmentSchema).optional().nullable(),
    Событие: z.array(sbisEventSchema).optional().nullable(),
  })
  .passthrough()

export type SbisDocument = z.infer<typeof sbisDocumentSchema>

export const sbisNavigationSchema = z
  .object({
    ЕстьЕще: z
      .union([z.boolean(), z.string()])
      .optional()
      .transform((value) => value === true || value === "Да" || value === "true"),
    РазмерСтраницы: optionalString,
    Страница: optionalString,
  })
  .passthrough()

export const sbisChangesResultSchema = z
  .object({
    Документ: z
      .array(sbisDocumentSchema)
      .optional()
      .nullable()
      .transform((items) => items ?? []),
    Навигация: sbisNavigationSchema.optional().nullable(),
  })
  .passthrough()

export type SbisChangesResult = z.infer<typeof sbisChangesResultSchema>

export const sbisDocumentsListResultSchema = z
  .object({
    Документ: z
      .array(sbisDocumentSchema)
      .optional()
      .nullable()
      .transform((items) => items ?? []),
    Навигация: sbisNavigationSchema.optional().nullable(),
  })
  .passthrough()

export type SbisDocumentsListResult = z.infer<typeof sbisDocumentsListResultSchema>

export function sbisJsonRpcEnvelopeSchema<T extends z.ZodTypeAny>(resultSchema: T) {
  return z
    .object({
      jsonrpc: z.string().optional(),
      id: z.union([z.string(), z.number(), z.null()]).optional(),
      result: resultSchema.optional(),
      error: sbisJsonRpcErrorSchema.optional().nullable(),
    })
    .passthrough()
}

/* ───────────── Внутренние контракты клиента СБИС ───────────── */

export type SbisListChangesParams = {
  lastEventId?: string | null
  lastDocumentId?: string | null
  fromDateTime?: string
  toDateTime?: string
  pageSize?: number
}

export type SbisListDocumentsParams = {
  fromDate: string // ДД.ММ.ГГГГ
  toDate: string // ДД.ММ.ГГГГ
  docType?: string
  page?: number
  pageSize?: number
}

export type SbisWriteDocumentAttachment = {
  fileName: string
  mimeType: string
  contentBase64: string
}

export type SbisWriteDocumentInput = {
  docType: EdoDocumentTypeValue
  docNumber: string
  docDate: string // ГГГГ-ММ-ДД
  totalAmount?: string | null // Десятичная строка с точкой, без float
  note?: string | null
  counterpartyInn: string
  counterpartyKpp?: string | null
  counterpartyName: string
  attachments: SbisWriteDocumentAttachment[]
}

export type SbisConnectionCheckResult = {
  ok: boolean
  mode: SbisApiMode
  latencyMs: number
  message: string
}

export type SbisDownloadedFile = {
  bytes: Buffer
  mimeType: string
  fileName?: string
}

export interface SbisClient {
  readonly mode: SbisApiMode
  testConnection(): Promise<SbisConnectionCheckResult>
  listChanges(params: SbisListChangesParams): Promise<SbisChangesResult>
  listDocuments(params: SbisListDocumentsParams): Promise<SbisDocumentsListResult>
  readDocument(externalId: string): Promise<SbisDocument>
  writeDocument(input: SbisWriteDocumentInput): Promise<SbisDocument>
  downloadFile(url: string): Promise<SbisDownloadedFile>
}

import type { z } from "zod"
import { SbisAuthError, SbisAuthManager } from "./auth"
import {
  isAllowedSbisDownloadUrl,
  redactSbisSecrets,
  SBIS_DEFAULT_API_URL,
  type SbisAuthCredentials,
} from "./config"
import {
  sbisChangesResultSchema,
  sbisDocumentSchema,
  sbisDocumentsListResultSchema,
  sbisJsonRpcEnvelopeSchema,
  type EdoDocumentTypeValue,
  type SbisChangesResult,
  type SbisClient,
  type SbisConnectionCheckResult,
  type SbisDocument,
  type SbisDocumentsListResult,
  type SbisDownloadedFile,
  type SbisListChangesParams,
  type SbisListDocumentsParams,
  type SbisWriteDocumentInput,
} from "./types"

/** Код асинхронной генерации PDF-формы в Saby API (нужен повторный GET через 3–5 с). */
export const SBIS_PDF_GENERATING_CODE = "00000000-0000-0000-0000-1AA0000F1002"

const DEFAULT_TIMEOUT_MS = 20_000
const DEFAULT_MAX_RETRIES = 2
const DEFAULT_RETRY_DELAY_MS = 400
const DEFAULT_PDF_POLL_RETRIES = 5
const DEFAULT_PDF_POLL_DELAY_MS = 3_000
const DEFAULT_MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024

export function isSbisPdfGeneratingPayload(status: number, bodyText: string): boolean {
  if (status === 202) return true
  if (bodyText.includes(SBIS_PDF_GENERATING_CODE)) return true
  return /файл\s+ещ[её]\s+формируется/i.test(bodyText)
}

export class SbisApiError extends Error {
  constructor(
    message: string,
    readonly options: {
      status?: number
      rpcCode?: string | number
      retryable?: boolean
      code?: string
    } = {},
  ) {
    super(message)
    this.name = "SbisApiError"
  }
}

export type LiveSbisClientOptions = {
  apiUrl?: string
  oauthUrl?: string
  credentials: SbisAuthCredentials | null
  orgInn?: string | null
  orgKpp?: string | null
  fetchImpl?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  timeoutMs?: number
  maxRetries?: number
  retryDelayMs?: number
  pdfPollRetries?: number
  pdfPollDelayMs?: number
  maxDownloadBytes?: number
  authManager?: SbisAuthManager
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null
  const seconds = Number(headerValue)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 15_000)
  }
  const timestamp = Date.parse(headerValue)
  if (!Number.isNaN(timestamp)) {
    return Math.min(Math.max(0, timestamp - Date.now()), 15_000)
  }
  return null
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599)
}

function parseFileNameFromDisposition(header: string | null): string | undefined {
  if (!header) return undefined
  const utf8Match = /filename\*=UTF-8''([^;\s]+)/i.exec(header)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1])
    } catch {
      return utf8Match[1]
    }
  }
  const plainMatch = /filename="([^"]+)"/i.exec(header) ?? /filename=([^;\s]+)/i.exec(header)
  return plainMatch?.[1]?.trim() || undefined
}

function formatIsoDateToSbis(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim())
  if (match) return `${match[3]}.${match[2]}.${match[1]}`
  return isoDate.trim()
}

function sbisOutboundDocType(docType: EdoDocumentTypeValue): string {
  switch (docType) {
    case "UPD":
      return "ДокОтгрИсх"
    case "ACT":
      return "ДокОтгрИсх"
    case "INVOICE":
      return "СчетИсх"
    case "CONTRACT":
      return "ДоговорИсх"
    case "CORRECTION":
      return "КоррИсх"
    default:
      return "ДокОтгрИсх"
  }
}

function buildPartyBlock(inn: string, kpp?: string | null, name?: string | null) {
  const cleanInn = inn.trim()
  if (cleanInn.length === 12) {
    const parts = (name ?? "").trim().split(/\s+/).filter(Boolean)
    return {
      СвФЛ: {
        ИНН: cleanInn,
        ...(parts[0] ? { Фамилия: parts[0] } : {}),
        ...(parts[1] ? { Имя: parts[1] } : {}),
        ...(parts[2] ? { Отчество: parts.slice(2).join(" ") } : {}),
      },
    }
  }
  return {
    СвЮЛ: {
      ИНН: cleanInn,
      ...(kpp?.trim() ? { КПП: kpp.trim() } : {}),
      ...(name?.trim() ? { Название: name.trim() } : {}),
    },
  }
}

/**
 * Типизированный JSON-RPC 2.0 клиент Saby / СБИС API (`https://online.sbis.ru/service/?srv=1`).
 * Поддерживает кэшируемую сервисную авторизацию, единовременный сброс токена на 401,
 * аккуратные повторы на 429/5xx, асинхронную догрузку печатных PDF-форм и защиту от утечки секретов.
 */
export class LiveSbisClient implements SbisClient {
  readonly mode = "live" as const
  private readonly apiUrl: string
  private readonly orgInn: string | null
  private readonly orgKpp: string | null
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly timeoutMs: number
  private readonly maxRetries: number
  private readonly retryDelayMs: number
  private readonly pdfPollRetries: number
  private readonly pdfPollDelayMs: number
  private readonly maxDownloadBytes: number
  readonly auth: SbisAuthManager
  private rpcSeq = 1

  constructor(options: LiveSbisClientOptions) {
    this.apiUrl = options.apiUrl ?? SBIS_DEFAULT_API_URL
    this.orgInn = options.orgInn ?? null
    this.orgKpp = options.orgKpp ?? null
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? (() => Date.now())
    this.sleep = options.sleep ?? defaultSleep
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES
    this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
    this.pdfPollRetries = options.pdfPollRetries ?? DEFAULT_PDF_POLL_RETRIES
    this.pdfPollDelayMs = options.pdfPollDelayMs ?? DEFAULT_PDF_POLL_DELAY_MS
    this.maxDownloadBytes = options.maxDownloadBytes ?? DEFAULT_MAX_DOWNLOAD_BYTES
    this.auth =
      options.authManager ??
      new SbisAuthManager({
        oauthUrl: options.oauthUrl,
        credentials: options.credentials,
        fetchImpl: this.fetchImpl,
        now: this.now,
        timeoutMs: this.timeoutMs,
      })
  }

  private redact(text: string, extraToken?: string): string {
    const secrets = this.auth.getActiveSecrets()
    if (extraToken) secrets.push(extraToken)
    return redactSbisSecrets(text, { extraSecrets: secrets })
  }

  private buildOurOrgFilter(): Record<string, unknown> | undefined {
    if (!this.orgInn) return undefined
    return buildPartyBlock(this.orgInn, this.orgKpp)
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
  }

  async callRpc<T extends z.ZodTypeAny>(
    method: string,
    params: Record<string, unknown>,
    resultSchema: T,
  ): Promise<z.infer<T>> {
    let authRetried = false
    let attempt = 0

    while (true) {
      let tokenEntry
      try {
        tokenEntry = await this.auth.getToken()
      } catch (error) {
        if (error instanceof SbisAuthError) {
          throw new SbisApiError(this.redact(error.message), {
            status: error.status,
            code: error.code,
            retryable: false,
          })
        }
        throw error
      }

      const rpcId = this.rpcSeq++
      const body = JSON.stringify({
        jsonrpc: "2.0",
        protocol: 5,
        method,
        params,
        id: rpcId,
      })

      try {
        const response = await this.fetchWithTimeout(this.apiUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json-rpc; charset=utf-8",
            Accept: "application/json",
            "X-SBISAccessToken": tokenEntry.accessToken,
            "User-Agent": "UK-ETRO-Portal/1.0",
          },
          body,
        })

        if (response.status === 401 && !authRetried) {
          authRetried = true
          this.auth.invalidate(tokenEntry.accessToken)
          continue
        }

        if (isRetryableStatus(response.status) && attempt < this.maxRetries) {
          const retryAfter = parseRetryAfterMs(response.headers.get("retry-after"))
          const delay = retryAfter ?? this.retryDelayMs * 2 ** attempt
          attempt += 1
          await this.sleep(delay)
          continue
        }

        const rawText = await response.text()
        if (!response.ok) {
          const safeDetail = this.redact(rawText.slice(0, 300), tokenEntry.accessToken)
          throw new SbisApiError(
            `СБИС API вернул ошибку HTTP ${response.status} для метода ${method}${safeDetail ? `: ${safeDetail}` : ""}.`,
            { status: response.status, retryable: isRetryableStatus(response.status), code: "HTTP_ERROR" },
          )
        }

        let json: unknown
        try {
          json = JSON.parse(rawText)
        } catch {
          throw new SbisApiError(`СБИС API вернул некорректный JSON для метода ${method}.`, {
            status: response.status,
            code: "INVALID_JSON",
          })
        }

        const envelope = sbisJsonRpcEnvelopeSchema(resultSchema).safeParse(json)
        if (!envelope.success) {
          throw new SbisApiError(`Ответ СБИС API (${method}) не соответствует ожидаемой структуре.`, {
            status: response.status,
            code: "INVALID_SCHEMA",
          })
        }

        if (envelope.data.error) {
          const rpcErr = envelope.data.error
          const rawMsg = [rpcErr.message, rpcErr.details].filter(Boolean).join(" — ")
          const safeMsg = this.redact(rawMsg || "Неизвестная ошибка RPC", tokenEntry.accessToken)
          throw new SbisApiError(`Ошибка СБИС (${method}): ${safeMsg}`, {
            status: response.status,
            rpcCode: rpcErr.code,
            code: "RPC_ERROR",
          })
        }

        if (envelope.data.result === undefined) {
          throw new SbisApiError(`Ответ СБИС API (${method}) не содержит поле result.`, {
            status: response.status,
            code: "EMPTY_RESULT",
          })
        }

        return envelope.data.result
      } catch (error) {
        if (error instanceof SbisApiError) throw error
        const isAbort = error instanceof Error && error.name === "AbortError"
        if (attempt < this.maxRetries) {
          attempt += 1
          await this.sleep(this.retryDelayMs * 2 ** (attempt - 1))
          continue
        }
        const rawMessage = isAbort
          ? `Превышено время ожидания ответа СБИС API (${method}).`
          : `Сетевая ошибка при обращении к СБИС API (${method}): ${error instanceof Error ? error.message : String(error)}`
        throw new SbisApiError(this.redact(rawMessage, tokenEntry.accessToken), {
          retryable: true,
          code: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
        })
      }
    }
  }

  async testConnection(): Promise<SbisConnectionCheckResult> {
    const started = this.now()
    try {
      await this.auth.getToken()
      await this.listChanges({ pageSize: 1 })
      return {
        ok: true,
        mode: "live",
        latencyMs: Math.max(0, this.now() - started),
        message: "Подключение к СБИС подтверждено: сервисная авторизация и JSON-RPC доступны.",
      }
    } catch (error) {
      const raw = error instanceof Error ? error.message : "Не удалось подключиться к СБИС."
      return {
        ok: false,
        mode: "live",
        latencyMs: Math.max(0, this.now() - started),
        message: this.redact(raw),
      }
    }
  }

  async listChanges(params: SbisListChangesParams = {}): Promise<SbisChangesResult> {
    const filter: Record<string, unknown> = {
      Навигация: {
        РазмерСтраницы: String(params.pageSize ?? 50),
      },
    }
    if (params.lastEventId) filter.ИдентификаторСобытия = params.lastEventId
    if (params.lastDocumentId) filter.ИдентификаторДокумента = params.lastDocumentId
    if (params.fromDateTime) filter.ДатаВремяС = params.fromDateTime
    if (params.toDateTime) filter.ДатаВремяПо = params.toDateTime
    const ourOrg = this.buildOurOrgFilter()
    if (ourOrg) filter.НашаОрганизация = ourOrg

    return this.callRpc("СБИС.СписокИзменений", { Фильтр: filter }, sbisChangesResultSchema)
  }

  async listDocuments(params: SbisListDocumentsParams): Promise<SbisDocumentsListResult> {
    const filter: Record<string, unknown> = {
      ДатаС: params.fromDate,
      ДатаПо: params.toDate,
      ...(params.docType ? { Тип: params.docType } : {}),
      Навигация: {
        РазмерСтраницы: String(params.pageSize ?? 50),
        Страница: String(params.page ?? 0),
      },
    }
    const ourOrg = this.buildOurOrgFilter()
    if (ourOrg) filter.НашаОрганизация = ourOrg

    return this.callRpc("СБИС.СписокДокументов", { Фильтр: filter }, sbisDocumentsListResultSchema)
  }

  async readDocument(externalId: string): Promise<SbisDocument> {
    return this.callRpc(
      "СБИС.ПрочитатьДокумент",
      {
        Документ: {
          Идентификатор: externalId,
        },
      },
      sbisDocumentSchema,
    )
  }

  async writeDocument(input: SbisWriteDocumentInput): Promise<SbisDocument> {
    const ourOrg = this.buildOurOrgFilter()
    const payload: Record<string, unknown> = {
      Документ: {
        Тип: sbisOutboundDocType(input.docType),
        Номер: input.docNumber,
        Дата: formatIsoDateToSbis(input.docDate),
        ...(input.totalAmount ? { Сумма: input.totalAmount } : {}),
        ...(input.note ? { Примечание: input.note } : {}),
        ...(ourOrg ? { НашаОрганизация: ourOrg } : {}),
        Контрагент: buildPartyBlock(input.counterpartyInn, input.counterpartyKpp, input.counterpartyName),
        Вложение: input.attachments.map((att) => ({
          Название: att.fileName,
          Файл: {
            Имя: att.fileName,
            ДвоичныеДанные: att.contentBase64,
          },
        })),
      },
    }

    return this.callRpc("СБИС.ЗаписатьДокумент", payload, sbisDocumentSchema)
  }

  async downloadFile(url: string): Promise<SbisDownloadedFile> {
    if (!isAllowedSbisDownloadUrl(url, this.apiUrl)) {
      throw new SbisApiError("Отклонена загрузка вложения по недоверенному адресу.", {
        code: "UNTRUSTED_DOWNLOAD_URL",
      })
    }

    const initialOrigin = new URL(url).origin
    const MAX_REDIRECTS = 5
    let currentUrl = url
    let redirectCount = 0
    let authRetried = false
    let pollAttempt = 0
    let retryAttempt = 0

    while (true) {
      const tokenEntry = await this.auth.getToken()
      const sameOrigin = new URL(currentUrl).origin === initialOrigin
      const headers: Record<string, string> = {
        "User-Agent": "UK-ETRO-Portal/1.0",
      }
      if (sameOrigin) {
        headers["X-SBISAccessToken"] = tokenEntry.accessToken
      }

      try {
        const response = await this.fetchWithTimeout(currentUrl, {
          method: "GET",
          redirect: "manual",
          headers,
        })

        if (
          response.status === 301 ||
          response.status === 302 ||
          response.status === 303 ||
          response.status === 307 ||
          response.status === 308
        ) {
          const locationHeader = response.headers.get("location")?.trim()
          if (!locationHeader) {
            throw new SbisApiError(
              `СБИС вернул редирект HTTP ${response.status} без заголовка Location.`,
              { status: response.status, code: "DOWNLOAD_FAILED", retryable: false },
            )
          }
          let nextUrl: string
          try {
            nextUrl = new URL(locationHeader, currentUrl).toString()
          } catch {
            throw new SbisApiError("Отклонена загрузка вложения по недоверенному адресу редиректа.", {
              status: response.status,
              code: "UNTRUSTED_DOWNLOAD_URL",
              retryable: false,
            })
          }
          if (!isAllowedSbisDownloadUrl(nextUrl, this.apiUrl)) {
            throw new SbisApiError("Отклонена загрузка вложения по недоверенному адресу редиректа.", {
              status: response.status,
              code: "UNTRUSTED_DOWNLOAD_URL",
              retryable: false,
            })
          }
          if (redirectCount >= MAX_REDIRECTS) {
            throw new SbisApiError("Превышено допустимое число перенаправлений при скачивании файла СБИС.", {
              status: response.status,
              code: "TOO_MANY_REDIRECTS",
              retryable: false,
            })
          }
          redirectCount += 1
          currentUrl = nextUrl
          continue
        }

        if (response.status === 401 && sameOrigin && !authRetried) {
          authRetried = true
          this.auth.invalidate(tokenEntry.accessToken)
          continue
        }

        const contentType = (response.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim().toLowerCase()

        // Saby генерирует печатную PDF-форму асинхронно и часто возвращает HTTP 500 / 200 / 202
        // с JSON-RPC предупреждением «Итоговый файл ещё формируется» или кодом 1AA0000F1002.
        // Обрабатываем этот случай ДО общего retry 5xx, чтобы корректно выждать паузу генерации (3 с).
        if (response.status === 202 || contentType.includes("json")) {
          const textBody = await response.text()
          if (isSbisPdfGeneratingPayload(response.status, textBody)) {
            if (pollAttempt < this.pdfPollRetries) {
              pollAttempt += 1
              currentUrl = url
              redirectCount = 0
              await this.sleep(this.pdfPollDelayMs)
              continue
            }
            throw new SbisApiError("СБИС не успел сформировать печатную PDF-форму. Повторите попытку чуть позже.", {
              status: response.status,
              retryable: true,
              code: "PDF_GENERATION_TIMEOUT",
            })
          }
          if (!response.ok) {
            if (isRetryableStatus(response.status) && retryAttempt < this.maxRetries) {
              const retryAfter = parseRetryAfterMs(response.headers.get("retry-after"))
              const delay = retryAfter ?? this.retryDelayMs * 2 ** retryAttempt
              retryAttempt += 1
              await this.sleep(delay)
              continue
            }
            const safeDetail = this.redact(textBody.slice(0, 200), tokenEntry.accessToken)
            throw new SbisApiError(
              `Не удалось скачать файл из СБИС (HTTP ${response.status})${safeDetail ? `: ${safeDetail}` : ""}.`,
              { status: response.status, code: "DOWNLOAD_FAILED" },
            )
          }
          throw new SbisApiError("СБИС вернул JSON вместо файла вложения.", {
            status: response.status,
            code: "UNEXPECTED_JSON_PAYLOAD",
            retryable: true,
          })
        }

        if (isRetryableStatus(response.status) && retryAttempt < this.maxRetries) {
          const retryAfter = parseRetryAfterMs(response.headers.get("retry-after"))
          const delay = retryAfter ?? this.retryDelayMs * 2 ** retryAttempt
          retryAttempt += 1
          await this.sleep(delay)
          continue
        }

        const contentLength = Number(response.headers.get("content-length") ?? "0")
        if (Number.isFinite(contentLength) && contentLength > this.maxDownloadBytes) {
          throw new SbisApiError("Файл вложения СБИС превышает допустимый размер.", {
            status: response.status,
            code: "FILE_TOO_LARGE",
          })
        }

        const arrayBuf = await response.arrayBuffer()
        if (arrayBuf.byteLength > this.maxDownloadBytes) {
          throw new SbisApiError("Файл вложения СБИС превышает допустимый размер.", {
            status: response.status,
            code: "FILE_TOO_LARGE",
          })
        }

        if (!response.ok) {
          const maybeText = Buffer.from(arrayBuf).toString("utf8")
          const safeDetail = this.redact(maybeText.slice(0, 200), tokenEntry.accessToken)
          throw new SbisApiError(
            `Не удалось скачать файл из СБИС (HTTP ${response.status})${safeDetail ? `: ${safeDetail}` : ""}.`,
            { status: response.status, code: "DOWNLOAD_FAILED" },
          )
        }

        return {
          bytes: Buffer.from(arrayBuf),
          mimeType: contentType || "application/octet-stream",
          fileName: parseFileNameFromDisposition(response.headers.get("content-disposition")),
        }
      } catch (error) {
        if (error instanceof SbisApiError) throw error
        if (retryAttempt < this.maxRetries) {
          retryAttempt += 1
          await this.sleep(this.retryDelayMs * 2 ** (retryAttempt - 1))
          continue
        }
        throw new SbisApiError(
          this.redact(
            `Сетевая ошибка при скачивании файла СБИС: ${error instanceof Error ? error.message : String(error)}`,
            tokenEntry.accessToken,
          ),
          { retryable: true, code: "DOWNLOAD_NETWORK_ERROR" },
        )
      }
    }
  }
}

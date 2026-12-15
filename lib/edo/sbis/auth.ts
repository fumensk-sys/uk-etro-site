import {
  redactSbisSecrets,
  SBIS_DEFAULT_OAUTH_URL,
  type SbisAuthCredentials,
} from "./config"
import { sbisOAuthResponseSchema } from "./types"

export class SbisAuthError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code: "CONFIG_MISSING" | "AUTH_FAILED" | "NETWORK_ERROR" | "INVALID_RESPONSE" = "AUTH_FAILED",
  ) {
    super(message)
    this.name = "SbisAuthError"
  }
}

export type SbisTokenEntry = {
  accessToken: string
  sid: string | null
  obtainedAt: number
  expiresAt: number
}

export type SbisAuthManagerOptions = {
  oauthUrl?: string
  credentials: SbisAuthCredentials | null
  fetchImpl?: typeof fetch
  now?: () => number
  /** Время жизни кэшированного сервисного токена (по умолчанию 23 ч). */
  ttlMs?: number
  /** Заблаговременное обновление до истечения TTL (по умолчанию 15 мин). */
  refreshAheadMs?: number
  timeoutMs?: number
}

const DEFAULT_TTL_MS = 23 * 60 * 60 * 1000
const DEFAULT_REFRESH_AHEAD_MS = 15 * 60 * 1000
const DEFAULT_TIMEOUT_MS = 15_000

/**
 * Сервисная авторизация Saby / СБИС (POST /oauth/service/).
 * Кэширует access_token и sid в памяти, объединяет параллельные запросы (лимит Saby — 5 сессий)
 * и поддерживает единовременный сброс токена при 401.
 */
export class SbisAuthManager {
  private readonly oauthUrl: string
  private readonly credentials: SbisAuthCredentials | null
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly refreshAheadMs: number
  private readonly timeoutMs: number

  private cached: SbisTokenEntry | null = null
  private inFlight: Promise<SbisTokenEntry> | null = null

  constructor(options: SbisAuthManagerOptions) {
    this.oauthUrl = options.oauthUrl ?? SBIS_DEFAULT_OAUTH_URL
    this.credentials = options.credentials
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? (() => Date.now())
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
    this.refreshAheadMs = options.refreshAheadMs ?? DEFAULT_REFRESH_AHEAD_MS
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  getActiveSecrets(): string[] {
    const secrets: string[] = []
    if (this.credentials) {
      secrets.push(this.credentials.appClientId, this.credentials.appSecret, this.credentials.secretKey)
    }
    if (this.cached) {
      secrets.push(this.cached.accessToken)
      if (this.cached.sid) secrets.push(this.cached.sid)
    }
    return secrets
  }

  /** Сбросить кэш токена (например, при получении 401 от API СБИС). */
  invalidate(failedToken?: string): void {
    if (!this.cached) return
    if (!failedToken || this.cached.accessToken === failedToken) {
      this.cached = null
    }
  }

  async getToken(options: { forceRefresh?: boolean } = {}): Promise<SbisTokenEntry> {
    if (!this.credentials) {
      throw new SbisAuthError(
        "Не заданы учётные данные СБИС (SBIS_APP_CLIENT_ID, SBIS_APP_SECRET, SBIS_SECRET_KEY).",
        undefined,
        "CONFIG_MISSING",
      )
    }

    const nowMs = this.now()
    if (!options.forceRefresh && this.cached && nowMs + this.refreshAheadMs < this.cached.expiresAt) {
      return this.cached
    }

    if (this.inFlight) {
      return this.inFlight
    }

    const request = this.fetchNewToken(this.credentials).finally(() => {
      if (this.inFlight === request) {
        this.inFlight = null
      }
    })
    this.inFlight = request
    return request
  }

  private async fetchNewToken(credentials: SbisAuthCredentials): Promise<SbisTokenEntry> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const secrets = [credentials.appClientId, credentials.appSecret, credentials.secretKey]

    try {
      const response = await this.fetchImpl(this.oauthUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Accept: "application/json",
          "User-Agent": "UK-ETRO-Portal/1.0",
        },
        body: JSON.stringify({
          app_client_id: credentials.appClientId,
          app_secret: credentials.appSecret,
          secret_key: credentials.secretKey,
        }),
        signal: controller.signal,
      })

      const rawText = await response.text()

      if (!response.ok) {
        const safeSnippet = redactSbisSecrets(rawText.slice(0, 300), { extraSecrets: secrets })
        const suffix = safeSnippet ? ` (${safeSnippet})` : ""
        throw new SbisAuthError(
          `Ошибка авторизации СБИС: код ответа ${response.status}${suffix}.`,
          response.status,
          "AUTH_FAILED",
        )
      }

      let parsedJson: unknown
      try {
        parsedJson = JSON.parse(rawText)
      } catch {
        throw new SbisAuthError(
          "Сервер авторизации СБИС вернул некорректный JSON.",
          response.status,
          "INVALID_RESPONSE",
        )
      }

      const parsed = sbisOAuthResponseSchema.safeParse(parsedJson)
      if (!parsed.success) {
        throw new SbisAuthError(
          "Ответ авторизации СБИС не соответствует ожидаемой схеме.",
          response.status,
          "INVALID_RESPONSE",
        )
      }

      const accessToken = parsed.data.access_token ?? parsed.data.token!
      const obtainedAt = this.now()
      const entry: SbisTokenEntry = {
        accessToken,
        sid: parsed.data.sid ?? null,
        obtainedAt,
        expiresAt: obtainedAt + this.ttlMs,
      }
      this.cached = entry
      return entry
    } catch (error) {
      if (error instanceof SbisAuthError) throw error
      const isAbort = error instanceof Error && error.name === "AbortError"
      const message = isAbort
        ? "Превышено время ожидания ответа авторизации СБИС."
        : redactSbisSecrets(
            `Сетевая ошибка при авторизации в СБИС: ${error instanceof Error ? error.message : String(error)}`,
            { extraSecrets: secrets },
          )
      throw new SbisAuthError(message, undefined, "NETWORK_ERROR")
    } finally {
      clearTimeout(timer)
    }
  }
}

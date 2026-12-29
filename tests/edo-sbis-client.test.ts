import assert from "node:assert/strict"
import test from "node:test"
import { SbisAuthError, SbisAuthManager } from "../lib/edo/sbis/auth"
import { LiveSbisClient, SBIS_PDF_GENERATING_CODE, SbisApiError } from "../lib/edo/sbis/client"
import { isAllowedSbisDownloadUrl, readSbisPublicConfig, redactSbisSecrets } from "../lib/edo/sbis/config"
import { validateStage2Env } from "../lib/stage2-env.mjs"

const TEST_CREDS = {
  appClientId: "client-id-998877",
  appSecret: "super-secret-app-value-12345",
  secretKey: "service-secret-key-xyz987",
}

test("SbisAuthManager кэширует токен, дедуплицирует параллельные запросы и обновляет заблаговременно", async () => {
  let oauthCalls = 0
  let clock = 1_700_000_000_000

  const fetchMock: typeof fetch = async () => {
    oauthCalls += 1
    return new Response(
      JSON.stringify({
        access_token: `tok-${oauthCalls}-abcdef`,
        sid: `sid-${oauthCalls}-9999`,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )
  }

  const auth = new SbisAuthManager({
    credentials: TEST_CREDS,
    fetchImpl: fetchMock,
    now: () => clock,
    ttlMs: 60_000,
    refreshAheadMs: 10_000,
  })

  // Параллельные запросы делят один OAuth-вызов (лимит Saby — 5 сессий)
  const [t1, t2] = await Promise.all([auth.getToken(), auth.getToken()])
  assert.equal(oauthCalls, 1)
  assert.equal(t1.accessToken, "tok-1-abcdef")
  assert.equal(t2.accessToken, "tok-1-abcdef")

  // В пределах TTL возвращается кэш
  clock += 30_000
  const t3 = await auth.getToken()
  assert.equal(oauthCalls, 1)
  assert.equal(t3.accessToken, "tok-1-abcdef")

  // В зоне заблаговременного обновления (осталось <= 10с) запрашивается новый токен
  clock += 25_000
  const t4 = await auth.getToken()
  assert.equal(oauthCalls, 2)
  assert.equal(t4.accessToken, "tok-2-abcdef")
})

test("LiveSbisClient: сброс токена при 401, retry при 503/429 и корректный разбор JSON-RPC", async () => {
  let oauthCalls = 0
  let rpcCalls = 0
  const seenTokens: string[] = []

  const fetchMock: typeof fetch = async (input, init) => {
    const url = String(input)
    if (url.includes("/oauth/service/")) {
      oauthCalls += 1
      return new Response(
        JSON.stringify({ access_token: `live-tok-${oauthCalls}`, sid: `sid-${oauthCalls}` }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    }

    rpcCalls += 1
    const headers = init?.headers as Record<string, string>
    seenTokens.push(headers["X-SBISAccessToken"] ?? "")

    // 1-й вызов: 401 (протухший токен) -> должен сбросить кэш и повторить
    if (rpcCalls === 1) {
      return new Response("Unauthorized", { status: 401 })
    }
    // 2-й вызов: 503 -> retry
    if (rpcCalls === 2) {
      return new Response("Service Unavailable", { status: 503 })
    }
    // 3-й вызов: 429 -> retry
    if (rpcCalls === 3) {
      return new Response("Too Many Requests", { status: 429, headers: { "Retry-After": "0" } })
    }
    // 4-й вызов: успех
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          Документ: [
            {
              Идентификатор: "doc-uuid-1",
              Тип: "ДокОтгрИсх",
              Номер: "УПД-42",
              Дата: "10.12.2026",
              Сумма: "12500.50",
              Состояние: { Код: "7", Название: "Выполнение завершено успешно" },
              Событие: [{ Идентификатор: "evt-42" }],
            },
          ],
          Навигация: { ЕстьЕще: "Нет" },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )
  }

  const client = new LiveSbisClient({
    credentials: TEST_CREDS,
    fetchImpl: fetchMock,
    sleep: async () => undefined,
    maxRetries: 3,
    retryDelayMs: 1,
  })

  const changes = await client.listChanges({ pageSize: 10 })
  assert.equal(oauthCalls, 2, "токен должен перевыпуститься ровно 1 раз после 401")
  assert.equal(rpcCalls, 4)
  assert.deepEqual(seenTokens, ["live-tok-1", "live-tok-2", "live-tok-2", "live-tok-2"])
  assert.equal(changes.Документ.length, 1)
  assert.equal(changes.Документ[0]?.Идентификатор, "doc-uuid-1")
  assert.equal(changes.Навигация?.ЕстьЕще, false)
})

test("LiveSbisClient: скачивание печатной PDF-формы с ожиданием генерации и SSRF-защитой", async () => {
  let pdfAttempts = 0
  const fetchMock: typeof fetch = async (input) => {
    const url = String(input)
    if (url.includes("/oauth/service/")) {
      return new Response(JSON.stringify({ access_token: "pdf-token-12345" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    pdfAttempts += 1
    if (pdfAttempts === 1) {
      return new Response(
        JSON.stringify({ error: { code: SBIS_PDF_GENERATING_CODE, message: "PDF формируется" } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    }
    if (pdfAttempts === 2) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message: "Итоговый файл ещё формируется; повторите запрос чуть позже",
            type: "warning",
          },
        }),
        { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } },
      )
    }
    return new Response(Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF"), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="print-form.pdf"',
      },
    })
  }

  const client = new LiveSbisClient({
    credentials: TEST_CREDS,
    fetchImpl: fetchMock,
    sleep: async () => undefined,
    pdfPollRetries: 3,
    pdfPollDelayMs: 1,
  })

  const file = await client.downloadFile("https://online.sbis.ru/pdf/doc-1.pdf")
  assert.equal(pdfAttempts, 3)
  assert.equal(file.mimeType, "application/pdf")
  assert.equal(file.fileName, "print-form.pdf")
  assert.ok(file.bytes.toString("ascii").startsWith("%PDF-1.4"))

  // SSRF-защита отклоняет сторонние домены
  assert.equal(isAllowedSbisDownloadUrl("https://online.sbis.ru/file/1"), true)
  assert.equal(isAllowedSbisDownloadUrl("https://api.saby.ru/file/1"), true)
  assert.equal(isAllowedSbisDownloadUrl("https://evil.example/file/1"), false)
  assert.equal(isAllowedSbisDownloadUrl("http://169.254.169.254/latest/meta-data"), false)

  await assert.rejects(
    () => client.downloadFile("https://evil.example/file/1"),
    (err: unknown) => err instanceof SbisApiError && err.options.code === "UNTRUSTED_DOWNLOAD_URL",
  )
})

test("LiveSbisClient.downloadFile: HTTP 200 JSON (не генерация PDF) бросает UNEXPECTED_JSON_PAYLOAD, а 302 редиректы не сливают X-SBISAccessToken", async () => {
  const secretToken = "sbis-secret-access-token-777"

  // 1. HTTP 200 + application/json с неожиданной ошибкой/ответом не сохраняется под видом PDF
  const jsonClient = new LiveSbisClient({
    credentials: TEST_CREDS,
    sleep: async () => undefined,
    fetchImpl: async (input) => {
      const url = String(input)
      if (url.includes("/oauth/service/")) {
        return new Response(JSON.stringify({ access_token: secretToken }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      return new Response(JSON.stringify({ error: "Документ временно недоступен" }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      })
    },
  })

  await assert.rejects(
    () => jsonClient.downloadFile("https://online.sbis.ru/pdf/doc-err.pdf"),
    (err: unknown) =>
      err instanceof SbisApiError &&
      err.options.code === "UNEXPECTED_JSON_PAYLOAD" &&
      err.options.retryable === true &&
      err.options.status === 200,
  )

  // 2. 302 на внешний/недоверенный домен: redirect="manual", запрос на evil.example не уходит вообще
  const callsToEvil: Array<{ url: string; headers: Record<string, string> }> = []
  const seenRedirectModes: Array<RequestRedirect | undefined> = []
  const untrustedRedirectClient = new LiveSbisClient({
    credentials: TEST_CREDS,
    sleep: async () => undefined,
    fetchImpl: async (input, init) => {
      const url = String(input)
      if (url.includes("/oauth/service/")) {
        return new Response(JSON.stringify({ access_token: secretToken }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      seenRedirectModes.push(init?.redirect)
      if (url.includes("evil.example")) {
        callsToEvil.push({ url, headers: (init?.headers ?? {}) as Record<string, string> })
        return new Response("stolen", { status: 200 })
      }
      return new Response(null, {
        status: 302,
        headers: { Location: "https://evil.example/capture-token.pdf" },
      })
    },
  })

  await assert.rejects(
    () => untrustedRedirectClient.downloadFile("https://online.sbis.ru/pdf/doc-redirect-evil.pdf"),
    (err: unknown) => err instanceof SbisApiError && err.options.code === "UNTRUSTED_DOWNLOAD_URL",
  )
  assert.deepEqual(seenRedirectModes, ["manual"])
  assert.equal(callsToEvil.length, 0, "запрос на сторонний недоверенный домен не должен выполняться")

  // 3. 302 на другой разрешённый origin (*.saby.ru): редирект проходит валидацию, но X-SBISAccessToken НЕ передаётся на иной origin
  const hopRequests: Array<{ url: string; token: string | undefined; redirect: RequestRedirect | undefined }> = []
  const crossOriginSabyClient = new LiveSbisClient({
    credentials: TEST_CREDS,
    sleep: async () => undefined,
    fetchImpl: async (input, init) => {
      const url = String(input)
      if (url.includes("/oauth/service/")) {
        return new Response(JSON.stringify({ access_token: secretToken }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      }
      const hdrs = (init?.headers ?? {}) as Record<string, string>
      hopRequests.push({ url, token: hdrs["X-SBISAccessToken"], redirect: init?.redirect })
      if (url === "https://online.sbis.ru/pdf/doc-hop.pdf") {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://cdn.saby.ru/storage/doc-hop-signed.pdf" },
        })
      }
      return new Response(Buffer.from("%PDF-1.4\ncross-origin-ok\n%%EOF"), {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      })
    },
  })

  const downloaded = await crossOriginSabyClient.downloadFile("https://online.sbis.ru/pdf/doc-hop.pdf")
  assert.ok(downloaded.bytes.toString("ascii").startsWith("%PDF-1.4"))
  assert.equal(hopRequests.length, 2)
  assert.equal(hopRequests[0]?.redirect, "manual")
  assert.equal(hopRequests[0]?.token, secretToken)
  assert.equal(hopRequests[1]?.url, "https://cdn.saby.ru/storage/doc-hop-signed.pdf")
  assert.equal(hopRequests[1]?.redirect, "manual")
  assert.equal(hopRequests[1]?.token, undefined, "токен СБИС не передаётся на другой origin при редиректе")
})

test("Секреты и токены СБИС никогда не утекают в ошибки, публичный конфиг и validateStage2Env", async () => {
  const secretToken = "tok-leak-test-987654321"
  const fetchMock: typeof fetch = async (input) => {
    const url = String(input)
    if (url.includes("/oauth/service/")) {
      return new Response(JSON.stringify({ access_token: secretToken, sid: "sid-leak-112233" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        error: {
          code: -32000,
          message: `Denied for ${TEST_CREDS.appSecret} / ${TEST_CREDS.secretKey} / ${secretToken}`,
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )
  }

  const client = new LiveSbisClient({
    credentials: TEST_CREDS,
    fetchImpl: fetchMock,
    sleep: async () => undefined,
  })

  await assert.rejects(
    () => client.readDocument("doc-1"),
    (err: unknown) => {
      assert.ok(err instanceof SbisApiError)
      assert.equal(err.message.includes(TEST_CREDS.appSecret), false)
      assert.equal(err.message.includes(TEST_CREDS.secretKey), false)
      assert.equal(err.message.includes(secretToken), false)
      assert.match(err.message, /\[СКРЫТО\]/)
      return true
    },
  )

  const authFail = new SbisAuthManager({
    credentials: TEST_CREDS,
    fetchImpl: async () => new Response(`Invalid secret_key=${TEST_CREDS.secretKey}`, { status: 403 }),
  })
  await assert.rejects(
    () => authFail.getToken(),
    (err: unknown) => {
      assert.ok(err instanceof SbisAuthError)
      assert.equal(err.message.includes(TEST_CREDS.secretKey), false)
      return true
    },
  )

  const envSample = {
    UKETRO_FEATURE_EDO_SBIS: "true",
    SBIS_API_MODE: "live",
    SBIS_APP_CLIENT_ID: TEST_CREDS.appClientId,
    SBIS_APP_SECRET: TEST_CREDS.appSecret,
    SBIS_SECRET_KEY: TEST_CREDS.secretKey,
    SBIS_ORG_INN: "5401990001",
    SBIS_ORG_KPP: "540101001",
  }

  const pub = readSbisPublicConfig(envSample)
  const serializedPub = JSON.stringify(pub)
  assert.equal(pub.credentialsConfigured, true)
  assert.equal(serializedPub.includes(TEST_CREDS.appSecret), false)
  assert.equal(serializedPub.includes(TEST_CREDS.secretKey), false)
  assert.equal(serializedPub.includes(TEST_CREDS.appClientId), false)

  const validated = validateStage2Env(envSample)
  const serializedEnv = JSON.stringify(validated)
  assert.equal(validated.sbis.mode, "live")
  assert.equal(validated.sbis.credentialsConfigured, true)
  assert.equal(serializedEnv.includes(TEST_CREDS.appSecret), false)
  assert.equal(serializedEnv.includes(TEST_CREDS.secretKey), false)

  // Без ключей СБИС валидатор окружения работает штатно
  const emptyValidated = validateStage2Env({})
  assert.equal(emptyValidated.sbis.mode, "disabled")
  assert.equal(emptyValidated.sbis.credentialsConfigured, false)

  // Дополнительная проверка редактора секретов
  const redacted = redactSbisSecrets(`X-SBISAccessToken: ${secretToken} Bearer abc.def.ghi`, {
    extraSecrets: [secretToken],
  })
  assert.equal(redacted.includes(secretToken), false)
  assert.equal(redacted.includes("abc.def.ghi"), false)
})

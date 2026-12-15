import { LiveSbisClient } from "./client"
import { readSbisAuthCredentials, readSbisPublicConfig } from "./config"
import { MockSbisClient } from "./mock-client"
import type { SbisClient } from "./types"

type EnvRecord = NodeJS.ProcessEnv | Record<string, string | undefined>

const MOCK_GLOBAL_KEY = Symbol.for("uketro.edo.sbis.mockClient")
const LIVE_GLOBAL_KEY = Symbol.for("uketro.edo.sbis.liveClient")

type ClientHolder = {
  [MOCK_GLOBAL_KEY]?: MockSbisClient
  [LIVE_GLOBAL_KEY]?: { fingerprint: string; client: LiveSbisClient }
}

/**
 * Возвращает активный клиент СБИС по текущей конфигурации окружения:
 * - `mock` → детерминированный `MockSbisClient` (кэшируется на процесс для предпросмотра черновиков);
 * - `live` → `LiveSbisClient` с кэшируемой сервисной авторизацией OAuth;
 * - `disabled` → `null`.
 */
export function getSbisClient(env: EnvRecord = process.env): SbisClient | null {
  const pub = readSbisPublicConfig(env)
  if (pub.mode === "disabled") return null

  const holder = globalThis as ClientHolder
  if (pub.mode === "mock") {
    holder[MOCK_GLOBAL_KEY] ??= new MockSbisClient()
    return holder[MOCK_GLOBAL_KEY]
  }

  const credentials = readSbisAuthCredentials(env)
  const fingerprint = `${pub.oauthUrl}|${pub.apiUrl}|${pub.orgInn ?? ""}|${pub.orgKpp ?? ""}|${Boolean(credentials)}`
  if (holder[LIVE_GLOBAL_KEY]?.fingerprint === fingerprint) {
    return holder[LIVE_GLOBAL_KEY].client
  }

  const client = new LiveSbisClient({
    oauthUrl: pub.oauthUrl,
    apiUrl: pub.apiUrl,
    credentials,
    orgInn: pub.orgInn,
    orgKpp: pub.orgKpp,
  })
  holder[LIVE_GLOBAL_KEY] = { fingerprint, client }
  return client
}

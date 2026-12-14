export class Stage2EnvError extends Error {
  code: string
}
export type Stage2Env = {
  smtp: {
    host: string | undefined
    port: number
    user: string | undefined
    password: string | undefined
    from: string | undefined
    secure: boolean
    configured: boolean
  }
  vapid: { publicKey: string | undefined; privateKey: string | undefined; subject: string } | null
  emailTransport: "direct_smtp" | "connector_relay"
  connector: { hmacConfigured: boolean; allowlistConfigured: boolean; tokenOnly: boolean }
  ingest: { tokenSha256: string | undefined; maxBodyMb: number }
  sbis: {
    mode: "disabled" | "mock" | "live"
    oauthUrl: string
    apiUrl: string
    orgInn: string | undefined
    orgKpp: string | undefined
    credentialsConfigured: boolean
  }
}
export function validateStage2Env(env?: Record<string, string | undefined>): Stage2Env

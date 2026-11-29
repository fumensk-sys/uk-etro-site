import { X509Certificate, createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import tls, { type PeerCertificate } from "node:tls"

// Политика TLS исходящих соединений службы (EWS, SMTP relay, API платформы).
//
// Правила (docs/ARCHITECTURE_SECURITY_AND_STAGE3.md):
//  - проверка цепочки ВСЕГДА включена (rejectUnauthorized: true); отключать её нельзя ни в коде, ни
//    через NODE_TLS_REJECT_UNAUTHORIZED — служба отказывается стартовать, если переменная равна 0;
//  - самоподписанный сертификат Exchange доверяется только явно: его PEM в caFile (доверенный корень)
//    плюс закрепление по SHA-256 отпечатку DER (pinSha256) — подмена сертификата с тем же CN отклоняется;
//  - имя сервера проверяется по SAN (servername; по умолчанию — хост из URL).

export type TlsPolicy = {
  caFile?: string
  /** SHA-256 отпечатки DER допустимых сертификатов сервера (hex, с двоеточиями или без). Пусто — без закрепления. */
  pinSha256?: string[]
  /** Имя для SNI и проверки SAN, если подключение идёт по IP или другому имени. */
  servername?: string
}

export class TlsPolicyError extends Error {}

const caCache = new Map<string, Buffer>()

export function normalizeFingerprint(value: string): string {
  const hex = value.replace(/[:\s-]/g, "").toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new TlsPolicyError(`Неверный SHA-256 отпечаток сертификата: ${value.slice(0, 16)}…`)
  return hex
}

export function certificateSha256(raw: Buffer): string {
  return createHash("sha256").update(raw).digest("hex")
}

export function assertTlsVerificationEnabled(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    throw new TlsPolicyError("NODE_TLS_REJECT_UNAUTHORIZED=0 запрещён: проверка сертификатов не отключается")
  }
}

/** Опции для https.request / tls.connect / nodemailer.tls. */
export function tlsOptions(policy: TlsPolicy, host: string): tls.ConnectionOptions & { checkServerIdentity: typeof tls.checkServerIdentity } {
  let ca: Buffer | undefined
  if (policy.caFile) {
    ca = caCache.get(policy.caFile) ?? readFileSync(policy.caFile)
    caCache.set(policy.caFile, ca)
  }
  const pins = new Set((policy.pinSha256 ?? []).map(normalizeFingerprint))
  const expectedName = policy.servername ?? host
  return {
    ...(ca ? { ca } : {}),
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
    servername: expectedName,
    checkServerIdentity(_hostname: string, cert: PeerCertificate): Error | undefined {
      const nameError = tls.checkServerIdentity(expectedName, cert)
      if (nameError) return nameError
      if (pins.size > 0) {
        const actual = cert.raw ? certificateSha256(cert.raw) : ""
        if (!pins.has(actual)) return new TlsPolicyError(`Сертификат ${expectedName} не совпадает с закреплённым отпечатком`)
      }
      return undefined
    },
  }
}

/** Отпечаток PEM-файла (для check-config: caFile должен совпадать с закреплением). */
export function pemSha256(file: string): string {
  return certificateSha256(Buffer.from(new X509Certificate(readFileSync(file)).raw))
}

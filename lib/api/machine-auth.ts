/**
 * Аутентификация машинного контура «LAN-шлюз → платформа» (ТЗ 2.5, 3.6.6; docs/ARCHITECTURE_SECURITY_AND_STAGE3.md).
 *
 * Каждый запрос коннектора подписан HMAC-SHA256:
 *   X-Connector-Id  идентификатор ключа (ротация: несколько ключей в CONNECTOR_HMAC_KEYS)
 *   X-Timestamp     Unix-время в секундах; допуск ±MACHINE_CLOCK_SKEW_SECONDS (300)
 *   X-Nonce         16–64 символа [A-Za-z0-9_-], одноразовый: повтор в окне — отказ (replay)
 *   X-Signature     hex(HMAC_SHA256(key, canonical))
 *   canonical = METHOD \n PATH?QUERY \n TIMESTAMP \n NONCE \n hex(SHA256(body))
 *
 * Плюс список разрешённых адресов CONNECTOR_ALLOWED_IPS (IP или CIDR IPv4/IPv6 через запятую);
 * адрес клиента берётся только из доверенного прокси (UKETRO_TRUST_PROXY, lib/security/request-security.ts).
 * Ключи хранятся только в закрытом EnvironmentFile; в журнал не пишутся ни ключи, ни подписи.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { isIP } from "node:net"
import { Prisma, type PrismaClient } from "@prisma/client"

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export const MACHINE_CLOCK_SKEW_SECONDS = 300
export const MACHINE_HEADERS = {
  connectorId: "x-connector-id",
  timestamp: "x-timestamp",
  nonce: "x-nonce",
  signature: "x-signature",
} as const

const KEY_ID = /^[a-z0-9._-]{1,64}$/
const NONCE = /^[A-Za-z0-9_-]{16,64}$/

export type HmacKeys = Map<string, Buffer>

export class MachineConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "MachineConfigError"
  }
}

/** `id1:секрет1,id2:секрет2`; секрет — base64/base64url или hex, не короче 32 байт. */
export function parseHmacKeys(value: string | undefined): HmacKeys {
  const keys: HmacKeys = new Map()
  if (!value?.trim()) return keys
  for (const part of value.split(",")) {
    const item = part.trim()
    if (!item) continue
    const index = item.indexOf(":")
    if (index <= 0) throw new MachineConfigError("CONNECTOR_HMAC_KEYS: формат id:секрет")
    const id = item.slice(0, index).trim().toLowerCase()
    const raw = item.slice(index + 1).trim()
    if (!KEY_ID.test(id)) throw new MachineConfigError("CONNECTOR_HMAC_KEYS: id — [a-z0-9._-], до 64 символов")
    const secret = /^[0-9a-f]+$/i.test(raw) && raw.length % 2 === 0 ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64")
    if (secret.length < 32) throw new MachineConfigError(`CONNECTOR_HMAC_KEYS: ключ «${id}» короче 32 байт`)
    keys.set(id, secret)
  }
  return keys
}

export function bodySha256(body: Uint8Array | string): string {
  return createHash("sha256").update(body).digest("hex")
}

export function canonicalRequest(input: { method: string; pathWithQuery: string; timestamp: string; nonce: string; bodySha256: string }): string {
  return [input.method.toUpperCase(), input.pathWithQuery, input.timestamp, input.nonce, input.bodySha256].join("\n")
}

export function signRequest(secret: Buffer, canonical: string): string {
  return createHmac("sha256", secret).update(canonical, "utf8").digest("hex")
}

function safeEqualHex(actualHex: string, expectedHex: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(actualHex)) return false
  const a = Buffer.from(actualHex.toLowerCase(), "hex")
  const b = Buffer.from(expectedHex, "hex")
  return a.length === b.length && timingSafeEqual(a, b)
}

// ===== IP allowlist =====

type Cidr = { family: 4 | 6; bits: bigint; prefix: number }

function ipToBigInt(ip: string): { family: 4 | 6; value: bigint } | null {
  const normalized = ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip
  const family = isIP(normalized)
  if (family === 4) {
    return { family: 4, value: normalized.split(".").reduce((acc, octet) => (acc << BigInt(8)) + BigInt(Number(octet)), BigInt(0)) }
  }
  if (family === 6) {
    const [head, tail = ""] = normalized.split("::")
    const left = head ? head.split(":") : []
    const right = tail ? tail.split(":") : []
    const groups = normalized.includes("::") ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left
    if (groups.length !== 8) return null
    return { family: 6, value: groups.reduce((acc, group) => (acc << BigInt(16)) + BigInt(parseInt(group || "0", 16)), BigInt(0)) }
  }
  return null
}

export function parseAllowlist(value: string | undefined): Cidr[] {
  const rules: Cidr[] = []
  for (const part of (value ?? "").split(/[,\s]+/)) {
    const item = part.trim()
    if (!item) continue
    const [address, prefixText] = item.split("/")
    const parsed = ipToBigInt(address)
    if (!parsed) throw new MachineConfigError(`CONNECTOR_ALLOWED_IPS: неверный адрес «${item}»`)
    const max = parsed.family === 4 ? 32 : 128
    const prefix = prefixText === undefined ? max : Number(prefixText)
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > max) throw new MachineConfigError(`CONNECTOR_ALLOWED_IPS: неверная маска «${item}»`)
    rules.push({ family: parsed.family, bits: parsed.value, prefix })
  }
  return rules
}

export function isAddressAllowed(address: string | null, rules: Cidr[]): boolean {
  if (rules.length === 0) return true
  if (!address) return false
  const parsed = ipToBigInt(address)
  if (!parsed) return false
  return rules.some((rule) => {
    if (rule.family !== parsed.family) return false
    const width = BigInt(rule.family === 4 ? 32 : 128)
    const shift = width - BigInt(rule.prefix)
    return (parsed.value >> shift) === (rule.bits >> shift)
  })
}

// ===== одноразовые nonce =====

export interface NonceStore {
  /** true — nonce записан впервые; false — уже был (повтор). */
  remember(connectorId: string, nonce: string, expiresAt: Date): Promise<boolean>
}

export function createPrismaNonceStore(db: PrismaClient): NonceStore {
  return {
    async remember(connectorId, nonce, expiresAt) {
      try {
        await db.machineNonce.create({ data: { nonce: `${connectorId}:${nonce}`, connectorId, expiresAt } })
        return true
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return false
        throw error
      }
    },
  }
}

export function createMemoryNonceStore(): NonceStore & { size(): number } {
  const seen = new Map<string, number>()
  return {
    async remember(connectorId, nonce, expiresAt) {
      // «Сейчас» — по часам проверки (expiresAt = now + 2 × допуск), а не Date.now(): иначе при подменённых
      // часах (тесты, сверка) запись сразу считалась бы просроченной и повтор nonce проходил.
      const now = expiresAt.getTime() - 2 * MACHINE_CLOCK_SKEW_SECONDS * 1000
      for (const [key, until] of seen) if (until < now) seen.delete(key)
      const key = `${connectorId}:${nonce}`
      if (seen.has(key)) return false
      seen.set(key, expiresAt.getTime())
      return true
    },
    size: () => seen.size,
  }
}

// ===== проверка запроса =====

export type MachineAuthFailure =
  | "IP_NOT_ALLOWED"
  | "SIGNATURE_MISSING"
  | "SIGNATURE_UNKNOWN_KEY"
  | "SIGNATURE_STALE"
  | "SIGNATURE_INVALID"
  | "SIGNATURE_REPLAY"

export type MachineAuthResult = { ok: true; connectorId: string } | { ok: false; reason: MachineAuthFailure }

export async function verifyMachineRequest(input: {
  method: string
  url: string
  headers: Headers
  body: Uint8Array
  clientIp: string | null
  keys: HmacKeys
  allowlist: Cidr[]
  nonces: NonceStore
  now?: Date
}): Promise<MachineAuthResult> {
  if (!isAddressAllowed(input.clientIp, input.allowlist)) return { ok: false, reason: "IP_NOT_ALLOWED" }
  const connectorId = input.headers.get(MACHINE_HEADERS.connectorId)?.trim().toLowerCase() ?? ""
  const timestamp = input.headers.get(MACHINE_HEADERS.timestamp)?.trim() ?? ""
  const nonce = input.headers.get(MACHINE_HEADERS.nonce)?.trim() ?? ""
  const signature = input.headers.get(MACHINE_HEADERS.signature)?.trim() ?? ""
  if (!connectorId || !timestamp || !nonce || !signature) return { ok: false, reason: "SIGNATURE_MISSING" }
  if (!NONCE.test(nonce) || !/^\d{9,11}$/.test(timestamp)) return { ok: false, reason: "SIGNATURE_INVALID" }
  const key = input.keys.get(connectorId)
  if (!key) return { ok: false, reason: "SIGNATURE_UNKNOWN_KEY" }
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000)
  if (Math.abs(nowSeconds - Number(timestamp)) > MACHINE_CLOCK_SKEW_SECONDS) return { ok: false, reason: "SIGNATURE_STALE" }

  const url = new URL(input.url)
  const expected = signRequest(
    key,
    canonicalRequest({ method: input.method, pathWithQuery: `${url.pathname}${url.search}`, timestamp, nonce, bodySha256: bodySha256(input.body) }),
  )
  if (!safeEqualHex(signature, expected)) return { ok: false, reason: "SIGNATURE_INVALID" }
  // nonce запоминается только после верной подписи: чужие запросы не засоряют хранилище.
  const fresh = await input.nonces.remember(connectorId, nonce, new Date((nowSeconds + 2 * MACHINE_CLOCK_SKEW_SECONDS) * 1000))
  if (!fresh) return { ok: false, reason: "SIGNATURE_REPLAY" }
  return { ok: true, connectorId }
}

export function readMachineSecurity(env: Env = process.env) {
  return {
    keys: parseHmacKeys(env.CONNECTOR_HMAC_KEYS),
    allowlist: parseAllowlist(env.CONNECTOR_ALLOWED_IPS),
  }
}

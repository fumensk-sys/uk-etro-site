import { createHash, createHmac, randomBytes } from "node:crypto"

// NTLMv2 (MS-NLMP) для EWS и SMTP AUTH Exchange: только клиентская сторона, без подписи/шифрования
// сообщений (транспорт уже под TLS). Поддерживается привязка к каналу (Extended Protection, EPA):
// MsvAvChannelBindings = MD5(gss_channel_bindings со строкой "tls-server-end-point:" + хеш сертификата),
// и MIC по Type1+Type2+Type3. MD4 реализован здесь: в OpenSSL 3 он вынесен в legacy-провайдер.
// Пароль хранится только в памяти процесса и в сообщения не попадает (только HMAC-производные).

// ===== MD4 (RFC 1320) =====
export function md4(input: Buffer): Buffer {
  const length = input.length
  const padded = Buffer.alloc(((length + 8) >> 6) * 64 + 64)
  input.copy(padded)
  padded[length] = 0x80
  padded.writeUInt32LE((length * 8) >>> 0, padded.length - 8)
  padded.writeUInt32LE(Math.floor((length * 8) / 2 ** 32), padded.length - 4)
  let a = 0x67452301
  let b = 0xefcdab89
  let c = 0x98badcfe
  let d = 0x10325476
  const rotl = (x: number, n: number) => ((x << n) | (x >>> (32 - n))) >>> 0
  const F = (x: number, y: number, z: number) => (x & y) | (~x & z)
  const G = (x: number, y: number, z: number) => (x & y) | (x & z) | (y & z)
  const H = (x: number, y: number, z: number) => x ^ y ^ z
  const x = new Array<number>(16)
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) x[i] = padded.readUInt32LE(offset + i * 4)
    const [aa, bb, cc, dd] = [a, b, c, d]
    for (const i of [0, 4, 8, 12]) {
      a = rotl((a + F(b, c, d) + x[i]!) >>> 0, 3)
      d = rotl((d + F(a, b, c) + x[i + 1]!) >>> 0, 7)
      c = rotl((c + F(d, a, b) + x[i + 2]!) >>> 0, 11)
      b = rotl((b + F(c, d, a) + x[i + 3]!) >>> 0, 19)
    }
    for (const i of [0, 1, 2, 3]) {
      a = rotl((a + G(b, c, d) + x[i]! + 0x5a827999) >>> 0, 3)
      d = rotl((d + G(a, b, c) + x[i + 4]! + 0x5a827999) >>> 0, 5)
      c = rotl((c + G(d, a, b) + x[i + 8]! + 0x5a827999) >>> 0, 9)
      b = rotl((b + G(c, d, a) + x[i + 12]! + 0x5a827999) >>> 0, 13)
    }
    for (const i of [0, 2, 1, 3]) {
      a = rotl((a + H(b, c, d) + x[i]! + 0x6ed9eba1) >>> 0, 3)
      d = rotl((d + H(a, b, c) + x[i + 8]! + 0x6ed9eba1) >>> 0, 9)
      c = rotl((c + H(d, a, b) + x[i + 4]! + 0x6ed9eba1) >>> 0, 11)
      b = rotl((b + H(c, d, a) + x[i + 12]! + 0x6ed9eba1) >>> 0, 15)
    }
    a = (a + aa) >>> 0
    b = (b + bb) >>> 0
    c = (c + cc) >>> 0
    d = (d + dd) >>> 0
  }
  const out = Buffer.alloc(16)
  out.writeUInt32LE(a, 0)
  out.writeUInt32LE(b, 4)
  out.writeUInt32LE(c, 8)
  out.writeUInt32LE(d, 12)
  return out
}

const utf16 = (value: string) => Buffer.from(value, "utf16le")
const hmacMd5 = (key: Buffer, ...data: Buffer[]) => {
  const h = createHmac("md5", key)
  for (const part of data) h.update(part)
  return h.digest()
}

export function ntowfv1(password: string): Buffer {
  return md4(utf16(password))
}

export function ntowfv2(password: string, user: string, domain: string): Buffer {
  return hmacMd5(ntowfv1(password), utf16(user.toUpperCase() + domain))
}

// ===== флаги и AV-пары =====
const NEGOTIATE_UNICODE = 0x00000001
const REQUEST_TARGET = 0x00000004
const NEGOTIATE_NTLM = 0x00000200
const NEGOTIATE_ALWAYS_SIGN = 0x00008000
const NEGOTIATE_EXTENDED_SESSIONSECURITY = 0x00080000
const NEGOTIATE_TARGET_INFO = 0x00800000
const NEGOTIATE_VERSION = 0x02000000
const NEGOTIATE_128 = 0x20000000
const NEGOTIATE_56 = 0x80000000

const TYPE1_FLAGS =
  (NEGOTIATE_UNICODE | REQUEST_TARGET | NEGOTIATE_NTLM | NEGOTIATE_ALWAYS_SIGN | NEGOTIATE_EXTENDED_SESSIONSECURITY | NEGOTIATE_TARGET_INFO | NEGOTIATE_VERSION | NEGOTIATE_128 | NEGOTIATE_56) >>> 0

const AV_EOL = 0
const AV_TIMESTAMP = 7
const AV_FLAGS = 6
const AV_CHANNEL_BINDINGS = 10
const AV_TARGET_NAME = 9

const SIGNATURE = Buffer.from("NTLMSSP\0", "ascii")
// Windows 10, NTLM revision 15 — поле Version (отладочное, сервер не проверяет).
const VERSION = Buffer.from([10, 0, 0x61, 0x4a, 0, 0, 0, 15])

export class NtlmError extends Error {}

export function createType1(): Buffer {
  const message = Buffer.alloc(40)
  SIGNATURE.copy(message, 0)
  message.writeUInt32LE(1, 8)
  message.writeUInt32LE(TYPE1_FLAGS, 12)
  // DomainName и Workstation пустые: имена передаются в Type3.
  message.writeUInt32LE(40, 20)
  message.writeUInt32LE(40, 28)
  VERSION.copy(message, 32)
  return message
}

export type Type2 = { flags: number; serverChallenge: Buffer; targetInfo: Buffer; raw: Buffer }

export function parseType2(raw: Buffer): Type2 {
  if (raw.length < 32 || !raw.subarray(0, 8).equals(SIGNATURE) || raw.readUInt32LE(8) !== 2) throw new NtlmError("Ответ сервера не является NTLM CHALLENGE_MESSAGE")
  const flags = raw.readUInt32LE(20)
  const serverChallenge = Buffer.from(raw.subarray(24, 32))
  let targetInfo = Buffer.alloc(0)
  if (raw.length >= 48) {
    const length = raw.readUInt16LE(40)
    const offset = raw.readUInt32LE(44)
    if (offset + length > raw.length) throw new NtlmError("Повреждённое поле TargetInfo")
    targetInfo = Buffer.from(raw.subarray(offset, offset + length))
  }
  return { flags, serverChallenge, targetInfo, raw }
}

type AvPair = { id: number; value: Buffer }

function readAvPairs(info: Buffer): AvPair[] {
  const pairs: AvPair[] = []
  let offset = 0
  while (offset + 4 <= info.length) {
    const id = info.readUInt16LE(offset)
    const length = info.readUInt16LE(offset + 2)
    if (id === AV_EOL) break
    pairs.push({ id, value: Buffer.from(info.subarray(offset + 4, offset + 4 + length)) })
    offset += 4 + length
  }
  return pairs
}

function writeAvPairs(pairs: AvPair[]): Buffer {
  const parts: Buffer[] = []
  for (const pair of pairs) {
    const head = Buffer.alloc(4)
    head.writeUInt16LE(pair.id, 0)
    head.writeUInt16LE(pair.value.length, 2)
    parts.push(head, pair.value)
  }
  parts.push(Buffer.alloc(4))
  return Buffer.concat(parts)
}

/** MD5 структуры gss_channel_bindings_struct с application data "tls-server-end-point:<hash>" (RFC 5929). */
export function channelBindingHash(serverCertificateDer: Buffer): Buffer {
  // RFC 5929: SHA-256 для подписей MD5/SHA-1/SHA-256 — у Exchange SHA-256; SHA-384/512 берутся как есть не нужны здесь.
  const certHash = createHash("sha256").update(serverCertificateDer).digest()
  const appData = Buffer.concat([Buffer.from("tls-server-end-point:", "ascii"), certHash])
  const struct = Buffer.alloc(20 + appData.length)
  // initiator/acceptor addrtype и длины адресов — нули; затем длина и сами application data.
  struct.writeUInt32LE(appData.length, 16)
  appData.copy(struct, 20)
  return createHash("md5").update(struct).digest()
}

/** Время Windows FILETIME (100-нс интервалы с 1601-01-01). */
export function fileTime(ms: number): Buffer {
  const value = (BigInt(ms) + 11644473600000n) * 10000n
  const out = Buffer.alloc(8)
  out.writeBigUInt64LE(value)
  return out
}

export type Credentials = { username: string; domain: string; password: string; workstation?: string }

export type Type3Options = {
  channelBindingCert?: Buffer
  /** Только для тестовых векторов. */
  clientChallenge?: Buffer
  timestamp?: Buffer
  exportedSessionKey?: Buffer
  type1?: Buffer
}

/** Разбор «DOMAIN\user» и «user@domain» в учётку NTLM. */
export function splitUser(username: string, domain?: string): { username: string; domain: string } {
  if (username.includes("\\")) {
    const [d = "", u = ""] = username.split("\\", 2)
    return { username: u, domain: domain ?? d }
  }
  if (!domain && username.includes("@")) return { username, domain: "" }
  return { username, domain: domain ?? "" }
}

export function computeNtlmv2(input: { responseKeyNt: Buffer; serverChallenge: Buffer; clientChallenge: Buffer; timestamp: Buffer; targetInfo: Buffer }) {
  const temp = Buffer.concat([
    Buffer.from([1, 1, 0, 0, 0, 0, 0, 0]),
    input.timestamp,
    input.clientChallenge,
    Buffer.alloc(4),
    input.targetInfo,
    Buffer.alloc(4),
  ])
  const ntProofStr = hmacMd5(input.responseKeyNt, input.serverChallenge, temp)
  return {
    ntProofStr,
    ntChallengeResponse: Buffer.concat([ntProofStr, temp]),
    lmChallengeResponse: Buffer.concat([hmacMd5(input.responseKeyNt, input.serverChallenge, input.clientChallenge), input.clientChallenge]),
    sessionBaseKey: hmacMd5(input.responseKeyNt, ntProofStr),
  }
}

export function createType3(type2: Type2, credentials: Credentials, options: Type3Options = {}): Buffer {
  const { username, domain } = splitUser(credentials.username, credentials.domain || undefined)
  const responseKeyNt = ntowfv2(credentials.password, username, domain)
  const clientChallenge = options.clientChallenge ?? randomBytes(8)

  const pairs = readAvPairs(type2.targetInfo)
  const serverTimestamp = pairs.find((pair) => pair.id === AV_TIMESTAMP)?.value
  const timestamp = options.timestamp ?? serverTimestamp ?? fileTime(Date.now())
  const withMic = Boolean(serverTimestamp)
  const extra: AvPair[] = []
  if (withMic) {
    const existing = pairs.find((pair) => pair.id === AV_FLAGS)
    const value = Buffer.alloc(4)
    value.writeUInt32LE(((existing ? existing.value.readUInt32LE(0) : 0) | 0x2) >>> 0)
    extra.push({ id: AV_FLAGS, value })
  }
  if (options.channelBindingCert) extra.push({ id: AV_CHANNEL_BINDINGS, value: channelBindingHash(options.channelBindingCert) })
  // MsvAvTargetName: SPN сервиса не известен заранее — передаём пустой (допускается спецификацией).
  extra.push({ id: AV_TARGET_NAME, value: Buffer.alloc(0) })
  const targetInfo = writeAvPairs([...pairs.filter((pair) => pair.id !== AV_FLAGS && pair.id !== AV_CHANNEL_BINDINGS && pair.id !== AV_TARGET_NAME), ...extra])

  const computed = computeNtlmv2({ responseKeyNt, serverChallenge: type2.serverChallenge, clientChallenge, timestamp, targetInfo })
  // С временной меткой сервера LMv2 не отправляется (Z(24)), MS-NLMP 3.1.5.1.2.
  const lm = withMic ? Buffer.alloc(24) : computed.lmChallengeResponse
  const nt = computed.ntChallengeResponse
  const domainBuf = utf16(domain)
  const userBuf = utf16(username)
  const hostBuf = utf16(credentials.workstation ?? "")

  const headerLength = 88 // с полем Version (8) и MIC (16)
  const fields = [lm, nt, domainBuf, userBuf, hostBuf, Buffer.alloc(0)]
  const offsets: number[] = []
  let cursor = headerLength
  for (const field of fields) {
    offsets.push(cursor)
    cursor += field.length
  }
  const message = Buffer.alloc(cursor)
  SIGNATURE.copy(message, 0)
  message.writeUInt32LE(3, 8)
  const writeField = (position: number, buffer: Buffer, offset: number) => {
    message.writeUInt16LE(buffer.length, position)
    message.writeUInt16LE(buffer.length, position + 2)
    message.writeUInt32LE(offset, position + 4)
  }
  writeField(12, lm, offsets[0]!)
  writeField(20, nt, offsets[1]!)
  writeField(28, domainBuf, offsets[2]!)
  writeField(36, userBuf, offsets[3]!)
  writeField(44, hostBuf, offsets[4]!)
  writeField(52, fields[5]!, offsets[5]!)
  const flags = (type2.flags & TYPE1_FLAGS) | NEGOTIATE_UNICODE | NEGOTIATE_NTLM
  message.writeUInt32LE(flags >>> 0, 60)
  VERSION.copy(message, 64)
  fields.forEach((field, index) => field.copy(message, offsets[index]!))

  if (withMic) {
    // Без KEY_EXCH экспортируемый ключ сеанса = SessionBaseKey.
    const exported = options.exportedSessionKey ?? computed.sessionBaseKey
    const type1 = options.type1 ?? createType1()
    hmacMd5(exported, type1, type2.raw, message).copy(message, 72)
  }
  return message
}

/** Пара шагов рукопожатия для одного соединения. */
export function createNtlmHandshake(credentials: Credentials) {
  const type1 = createType1()
  return {
    negotiate: () => type1.toString("base64"),
    authenticate: (challengeBase64: string, channelBindingCert?: Buffer) =>
      createType3(parseType2(Buffer.from(challengeBase64, "base64")), credentials, { channelBindingCert, type1 }).toString("base64"),
  }
}

/** Значение NTLM-челленджа из заголовков WWW-Authenticate (IIS отдаёт несколько). */
export function ntlmChallengeFromHeader(header: string | string[] | undefined): string | null {
  const values = header === undefined ? [] : Array.isArray(header) ? header : header.split(/,(?=\s*(?:NTLM|Negotiate|Basic|Bearer)\b)/i)
  for (const value of values) {
    const match = /^\s*(?:NTLM|Negotiate)\s+([A-Za-z0-9+/=]+)\s*$/i.exec(value)
    if (match?.[1] && Buffer.from(match[1], "base64").subarray(0, 8).equals(SIGNATURE)) return match[1]
  }
  return null
}

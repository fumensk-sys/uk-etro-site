import assert from "node:assert/strict"
import test from "node:test"
import {
  channelBindingHash,
  computeNtlmv2,
  createType1,
  createType3,
  md4,
  ntlmChallengeFromHeader,
  ntowfv1,
  ntowfv2,
  parseType2,
  splitUser,
} from "../src/ntlm.js"

const hex = (value: string) => Buffer.from(value.replace(/\s+/g, ""), "hex")

test("MD4: векторы RFC 1320", () => {
  assert.equal(md4(Buffer.from("")).toString("hex"), "31d6cfe0d16ae931b73c59d7e0c089c0")
  assert.equal(md4(Buffer.from("abc")).toString("hex"), "a448017aaf21d8525fc10ae87aa6729d")
  assert.equal(md4(Buffer.from("message digest")).toString("hex"), "d9130a8164549fe818874806e1c7014b")
  assert.equal(md4(Buffer.from("12345678901234567890123456789012345678901234567890123456789012345678901234567890")).toString("hex"), "e33b4ddc9c38f2199c3e7b164fcc0536")
})

test("NTOWFv1/NTOWFv2: векторы MS-NLMP 4.2.2.1.2 и 4.2.4.1.1", () => {
  assert.equal(ntowfv1("Password").toString("hex"), "a4f49c406510bdcab6824ee7c30fd852")
  assert.equal(ntowfv2("Password", "User", "Domain").toString("hex"), "0c868a403bfd7a93a3001ef22ef02e3f")
})

// MS-NLMP 4.2.4: AV-пары Domain/Server, время 0, клиентский вызов 0xaa×8, серверный 0123456789abcdef.
const TARGET_INFO = hex("02000c0044006f006d00610069006e0001000c005300650072007600650072000000 0000")

test("NTLMv2: NTProofStr, LMv2 и ключ сеанса — векторы MS-NLMP 4.2.4.2", () => {
  const result = computeNtlmv2({
    responseKeyNt: ntowfv2("Password", "User", "Domain"),
    serverChallenge: hex("0123456789abcdef"),
    clientChallenge: hex("aaaaaaaaaaaaaaaa"),
    timestamp: Buffer.alloc(8),
    targetInfo: TARGET_INFO,
  })
  assert.equal(result.ntProofStr.toString("hex"), "68cd0ab851e51c96aabc927bebef6a1c")
  assert.equal(result.lmChallengeResponse.toString("hex"), "86c35097ac9cec102554764a57cccc19aaaaaaaaaaaaaaaa")
  assert.equal(result.sessionBaseKey.toString("hex"), "8de40ccadbc14a82f15cb0ad0de95ca3")
})

function challenge(targetInfo: Buffer): Buffer {
  const message = Buffer.alloc(48 + targetInfo.length)
  Buffer.from("NTLMSSP\0", "ascii").copy(message, 0)
  message.writeUInt32LE(2, 8)
  message.writeUInt32LE(0xe28a8235, 20)
  hex("0123456789abcdef").copy(message, 24)
  message.writeUInt16LE(targetInfo.length, 40)
  message.writeUInt16LE(targetInfo.length, 42)
  message.writeUInt32LE(48, 44)
  targetInfo.copy(message, 48)
  return message
}

test("Type3: поля разбираются, с меткой времени сервера — Z(24) вместо LMv2, MIC и привязка канала", () => {
  const timestamp = hex("0090d336b734c301")
  const info = Buffer.concat([TARGET_INFO.subarray(0, TARGET_INFO.length - 4), hex("07000800"), timestamp, Buffer.alloc(4)])
  const type2 = parseType2(challenge(info))
  assert.equal(type2.serverChallenge.toString("hex"), "0123456789abcdef")
  const cert = Buffer.from("fake-der-certificate")
  const type3 = createType3(type2, { username: "UK\\svc-connector", domain: "", password: "Password" }, { channelBindingCert: cert, clientChallenge: hex("aaaaaaaaaaaaaaaa") })
  assert.equal(type3.readUInt32LE(8), 3)
  const field = (pos: number) => type3.subarray(type3.readUInt32LE(pos + 4), type3.readUInt32LE(pos + 4) + type3.readUInt16LE(pos))
  assert.deepEqual(field(12), Buffer.alloc(24))
  assert.equal(field(28).toString("utf16le"), "UK")
  assert.equal(field(36).toString("utf16le"), "svc-connector")
  assert.notDeepEqual(type3.subarray(72, 88), Buffer.alloc(16), "MIC заполнен")
  assert.ok(field(20).includes(channelBindingHash(cert)), "MsvAvChannelBindings в ответе")
  assert.equal(channelBindingHash(cert).length, 16)
})

test("Type1, заголовки и разбор учётки", () => {
  const type1 = createType1()
  assert.equal(type1.subarray(0, 8).toString("ascii"), "NTLMSSP\0")
  assert.equal(type1.readUInt32LE(8), 1)
  const t2 = challenge(TARGET_INFO).toString("base64")
  assert.equal(ntlmChallengeFromHeader(["Negotiate", `NTLM ${t2}`]), t2)
  assert.equal(ntlmChallengeFromHeader("NTLM, Negotiate"), null)
  assert.deepEqual(splitUser("UK\\svc"), { username: "svc", domain: "UK" })
  assert.deepEqual(splitUser("svc@uk.local"), { username: "svc@uk.local", domain: "" })
  assert.throws(() => parseType2(Buffer.from("garbage")))
})

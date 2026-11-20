import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { X509Certificate } from "node:crypto"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import https from "node:https"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { httpRequest, TransportError } from "../src/http.js"
import { assertTlsVerificationEnabled, certificateSha256, normalizeFingerprint, pemSha256 } from "../src/tls.js"

// Закрепление сертификата на настоящем TLS: самоподписанный сертификат, как у Exchange УК
// (CN=mail.uketro.ru, SAN srv-mail.uk.local). Сертификат генерируется на лету через openssl.

function openssl(): string | null {
  const candidates = [process.env.OPENSSL_BIN, "openssl", "C:\\Program Files\\Git\\usr\\bin\\openssl.exe"].filter((value): value is string => Boolean(value))
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ["version"], { stdio: "ignore" })
      return candidate
    } catch {
      // нет в этом месте
    }
  }
  return null
}

function makeCert(dir: string, name: string) {
  const bin = openssl()!
  const key = path.join(dir, `${name}.key.pem`)
  const cert = path.join(dir, `${name}.pem`)
  execFileSync(bin, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=mail.uketro.ru", "-addext", "subjectAltName=DNS:srv-mail.uk.local,DNS:localhost"], { stdio: "ignore" })
  return { key: readFileSync(key), cert: readFileSync(cert), certFile: cert }
}

async function serve(t: test.TestContext, creds: { key: Buffer; cert: Buffer }) {
  const server = https.createServer({ key: creds.key, cert: creds.cert }, (_req, res) => res.end("ok"))
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return `https://localhost:${(server.address() as AddressInfo).port}/`
}

const skip = openssl() ? false : "openssl недоступен"

test("самоподписанный сертификат без caFile отклоняется (проверка цепочки не отключается)", { skip }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "tls-"))
  const url = await serve(t, makeCert(dir, "exchange"))
  await assert.rejects(httpRequest({ url, method: "GET", timeoutMs: 3000 }), TransportError)
})

test("caFile + верный SHA-256 — соединение; подменённый сертификат с тем же CN и чужой пин — отказ", { skip }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "tls-"))
  const real = makeCert(dir, "exchange")
  const fake = makeCert(dir, "attacker")
  const pin = pemSha256(real.certFile)
  const url = await serve(t, real)
  const ok = await httpRequest({ url, method: "GET", timeoutMs: 3000, tls: { caFile: real.certFile, pinSha256: [pin], servername: "srv-mail.uk.local" } })
  assert.equal(ok.status, 200)
  assert.equal(certificateSha256(ok.peerCertificate!), pin, "сертификат сервера доступен для привязки канала NTLM")
  // Злоумышленник с собственным самоподписанным CN=mail.uketro.ru: даже если его сертификат попал в доверенные — пин не совпадает.
  const both = path.join(dir, "both.pem")
  writeFileSync(both, Buffer.concat([real.cert, fake.cert]))
  const attackerUrl = await serve(t, fake)
  await assert.rejects(httpRequest({ url: attackerUrl, method: "GET", timeoutMs: 3000, tls: { caFile: both, pinSha256: [pin] } }), /закреплённым отпечатком|не совпадает/)
  // Имя вне SAN — отказ даже с верным пином.
  await assert.rejects(httpRequest({ url, method: "GET", timeoutMs: 3000, tls: { caFile: real.certFile, pinSha256: [pin], servername: "evil.example" } }))
})

test("отпечаток: формат с двоеточиями, запрет NODE_TLS_REJECT_UNAUTHORIZED=0", () => {
  const pin = "52:E2:8E:0D:7A:98:ED:C3:21:96:59:C9:E9:27:BB:4A:D1:2E:39:1D:69:7F:7A:F2:A0:AF:5B:A6:A0:EE:19:8A"
  assert.equal(normalizeFingerprint(pin), "52e28e0d7a98edc3219659c9e927bb4ad12e391d697f7af2a0af5ba6a0ee198a")
  assert.throws(() => normalizeFingerprint("F82C5F03834273BD54089C85A2D26F64DECB3AA3"), /SHA-256/, "SHA-1 не принимается вместо SHA-256")
  assert.throws(() => assertTlsVerificationEnabled({ NODE_TLS_REJECT_UNAUTHORIZED: "0" }))
  assert.doesNotThrow(() => assertTlsVerificationEnabled({}))
  assert.ok(X509Certificate)
})

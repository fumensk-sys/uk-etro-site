import http from "node:http"
import https from "node:https"
import { XMLParser } from "fast-xml-parser"
import { httpRequest, type HttpRequest, type HttpResponse } from "../http.js"
import { createNtlmHandshake, ntlmChallengeFromHeader } from "../ntlm.js"
import type { TlsPolicy } from "../tls.js"

// Прямой SOAP-клиент EWS: только SyncFolderItems и GetItem, только чтение (п. 3.6.2).
// Аутентификация: NTLMv2 с привязкой канала (по умолчанию; Exchange УК объявляет только Negotiate/NTLM)
// или Basic. Сертификат — по политике tls.ts (самоподписанный CN=mail.uketro.ru: caFile + закрепление SHA-256).

export type EwsOptions = {
  url: string
  username: string
  password: string
  authMode?: "ntlm" | "basic"
  domain?: string
  mailbox?: string
  folder: string
  pageSize: number
  timeoutMs: number
  caFile?: string
  tls?: TlsPolicy
}

export type SyncChange = { itemKey: string; changeKey: string | null }
export type SyncResult = { syncState: string; changes: SyncChange[]; includesLast: boolean }

export class EwsError extends Error {
  constructor(readonly code: string, message: string, readonly backOffMs: number | null = null) {
    super(message)
  }
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false })

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

// RequestServerVersion Exchange2013_SP1 — проверено на Exchange 2019 (SRV-MAIL, 15.2.221.12).
// Служебный ящик открывается делегированным доступом FullAccess через Mailbox в DistinguishedFolderId,
// без олицетворения (ApplicationImpersonation не нужна).
function envelope(body: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"
  xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"
  xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages">
  <soap:Header><t:RequestServerVersion Version="Exchange2013_SP1"/></soap:Header>
  <soap:Body>${body}</soap:Body>
</soap:Envelope>`
}

function folderXml(folder: string, mailbox?: string): string {
  const box = mailbox ? `<t:Mailbox><t:EmailAddress>${escapeXml(mailbox)}</t:EmailAddress></t:Mailbox>` : ""
  return `<t:DistinguishedFolderId Id="${escapeXml(folder)}">${box}</t:DistinguishedFolderId>`
}

const asArray = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value])

export function createEwsClient(options: EwsOptions) {
  const tls: TlsPolicy = { ...options.tls, caFile: options.tls?.caFile ?? options.caFile }
  const mode = options.authMode ?? "ntlm"

  async function post(xml: string, maxResponseBytes: number): Promise<HttpResponse> {
    const base: HttpRequest = {
      url: options.url,
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8" },
      body: xml,
      timeoutMs: options.timeoutMs,
      tls,
      maxResponseBytes,
    }
    if (mode === "basic") {
      const authorization = `Basic ${Buffer.from(`${options.username}:${options.password}`, "utf8").toString("base64")}`
      return httpRequest({ ...base, headers: { ...base.headers, Authorization: authorization } })
    }
    // NTLM аутентифицирует соединение: оба шага рукопожатия — по одному сокету (maxSockets 1, keep-alive).
    const agent = options.url.startsWith("https:") ? new https.Agent({ keepAlive: true, maxSockets: 1 }) : new http.Agent({ keepAlive: true, maxSockets: 1 })
    try {
      const handshake = createNtlmHandshake({ username: options.username, domain: options.domain ?? "", password: options.password })
      const first = await httpRequest({
        ...base,
        agent,
        body: "",
        headers: { ...base.headers, "Content-Length": "0", Authorization: `NTLM ${handshake.negotiate()}` },
        maxResponseBytes: 64 * 1024,
      })
      if (first.status !== 401) return first
      const challenge = ntlmChallengeFromHeader(first.headers["www-authenticate"])
      if (!challenge) throw new EwsError("UNAUTHORIZED", "EWS не предложил NTLM-вызов (проверьте схемы аутентификации EWS)")
      const authenticate = handshake.authenticate(challenge, first.peerCertificate ?? undefined)
      return await httpRequest({ ...base, agent, headers: { ...base.headers, Authorization: `NTLM ${authenticate}` } })
    } finally {
      agent.destroy()
    }
  }

  async function call(body: string, maxResponseBytes: number): Promise<Record<string, unknown>> {
    const response: HttpResponse = await post(envelope(body), maxResponseBytes)
    if (response.status === 401) throw new EwsError("UNAUTHORIZED", "EWS отклонил учётную запись")
    if (response.status >= 300 && response.status < 400) throw new EwsError("REDIRECT", "EWS ответил перенаправлением, перенаправления не выполняются")
    const parsed = parser.parse(response.body.toString("utf8")) as Record<string, unknown>
    const soapBody = (parsed.Envelope as Record<string, unknown> | undefined)?.Body as Record<string, unknown> | undefined
    if (!soapBody) throw new EwsError(`HTTP_${response.status}`, `EWS вернул ответ без SOAP (HTTP ${response.status})`)
    if (soapBody.Fault) throw new EwsError("SOAP_FAULT", `SOAP Fault (HTTP ${response.status})`)
    return soapBody
  }

  function firstMessage(body: Record<string, unknown>, responseName: string, messageName: string): Record<string, unknown> {
    const response = body[responseName] as Record<string, unknown> | undefined
    const messages = (response?.ResponseMessages as Record<string, unknown> | undefined)?.[messageName]
    const message = asArray(messages as Record<string, unknown> | Record<string, unknown>[])[0]
    if (!message) throw new EwsError("BAD_RESPONSE", `В ответе EWS нет ${messageName}`)
    const code = String(message.ResponseCode ?? "")
    if (message["@ResponseClass"] !== "Success" || (code && code !== "NoError")) {
      const xml = message.MessageXml as Record<string, unknown> | undefined
      const backOff = Number(asArray(xml?.Value as Record<string, unknown> | Record<string, unknown>[])
        .find((value) => value["@Name"] === "BackOffMilliseconds")?.["#text"])
      throw new EwsError(code || "ERROR", String(message.MessageText ?? code), Number.isFinite(backOff) ? backOff : null)
    }
    return message
  }

  async function syncFolderItems(syncState: string | null): Promise<SyncResult> {
    const body = await call(`<m:SyncFolderItems>
      <m:ItemShape><t:BaseShape>IdOnly</t:BaseShape></m:ItemShape>
      <m:SyncFolderId>${folderXml(options.folder, options.mailbox)}</m:SyncFolderId>
      ${syncState ? `<m:SyncState>${escapeXml(syncState)}</m:SyncState>` : ""}
      <m:MaxChangesReturned>${options.pageSize}</m:MaxChangesReturned>
      <m:SyncScope>NormalItems</m:SyncScope>
    </m:SyncFolderItems>`, 8 * 1024 * 1024)
    const message = firstMessage(body, "SyncFolderItemsResponse", "SyncFolderItemsResponseMessage")
    const changes = message.Changes as Record<string, unknown> | undefined
    const created = asArray(changes?.Create as Record<string, unknown> | Record<string, unknown>[])
    const result: SyncChange[] = []
    for (const change of created) {
      for (const kind of Object.keys(change)) {
        const item = change[kind] as Record<string, unknown>
        const id = item?.ItemId as Record<string, unknown> | undefined
        if (id?.["@Id"]) result.push({ itemKey: String(id["@Id"]), changeKey: (id["@ChangeKey"] as string | undefined) ?? null })
      }
    }
    return {
      syncState: String(message.SyncState ?? ""),
      changes: result,
      includesLast: String(message.IncludesLastItemInRange ?? "true") === "true",
    }
  }

  async function getMime(itemKey: string, maxBytes: number): Promise<{ mime: Buffer; receivedAt: string | null }> {
    const body = await call(`<m:GetItem>
      <m:ItemShape>
        <t:BaseShape>IdOnly</t:BaseShape>
        <t:IncludeMimeContent>true</t:IncludeMimeContent>
        <t:AdditionalProperties><t:FieldURI FieldURI="item:DateTimeReceived"/></t:AdditionalProperties>
      </m:ItemShape>
      <m:ItemIds><t:ItemId Id="${escapeXml(itemKey)}"/></m:ItemIds>
    </m:GetItem>`, Math.ceil(maxBytes * 1.4) + 64 * 1024)
    const message = firstMessage(body, "GetItemResponse", "GetItemResponseMessage")
    const items = message.Items as Record<string, unknown> | undefined
    const item = items ? (Object.values(items)[0] as Record<string, unknown> | undefined) : undefined
    const mime = item?.MimeContent as Record<string, unknown> | string | undefined
    const base64 = typeof mime === "string" ? mime : (mime?.["#text"] as string | undefined)
    if (!base64) throw new EwsError("NO_MIME", "EWS не вернул MimeContent")
    return { mime: Buffer.from(base64, "base64"), receivedAt: (item?.DateTimeReceived as string | undefined) ?? null }
  }

  return { syncFolderItems, getMime }
}

export type EwsClient = ReturnType<typeof createEwsClient>

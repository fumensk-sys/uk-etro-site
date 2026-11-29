import { createHmac, randomBytes } from "node:crypto"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { fileTime, ntowfv2, splitUser } from "../ntlm.js"

// Мок EWS для тестов и демонстрации: тот же SOAP, что у Exchange, для SyncFolderItems и GetItem.
// Реальный Exchange в разработке не используется (TEAM.md, раздел 2).
//
// Сбои: busy (ErrorServerBusy с BackOffMilliseconds), invalidSyncState, http500, drop (обрыв соединения).

export type MockFault = "busy" | "invalidSyncState" | "http500" | "drop"
export type MockItem = { id: string; changeKey: string; mime: Buffer; receivedAt: string }

export type MockEws = {
  url: string
  addItem(mime: Buffer | string, receivedAt?: string): MockItem
  failNext(fault: MockFault, times?: number, operation?: "SyncFolderItems" | "GetItem"): void
  requests: Array<{ operation: string; syncState: string | null }>
  close(): Promise<void>
}

const NS = `xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"`

function soap(body: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><s:Envelope ${NS}><s:Body>${body}</s:Body></s:Envelope>`
}

function errorMessage(response: string, message: string, code: string, text: string, xml = ""): string {
  return soap(`<m:${response}><m:ResponseMessages><m:${message} ResponseClass="Error"><m:MessageText>${text}</m:MessageText><m:ResponseCode>${code}</m:ResponseCode>${xml}</m:${message}></m:ResponseMessages></m:${response}>`)
}

// Серверная сторона NTLM для мока: CHALLENGE с меткой времени (как у Exchange) и проверка NTProofStr.
function mockType2(challenge: Buffer): Buffer {
  const av = (id: number, value: Buffer) => {
    const head = Buffer.alloc(4)
    head.writeUInt16LE(id, 0)
    head.writeUInt16LE(value.length, 2)
    return Buffer.concat([head, value])
  }
  const timestamp = fileTime(Date.now())
  const targetInfo = Buffer.concat([av(2, Buffer.from("UK", "utf16le")), av(1, Buffer.from("SRV-MAIL", "utf16le")), av(7, timestamp), Buffer.alloc(4)])
  const message = Buffer.alloc(48 + targetInfo.length)
  Buffer.from("NTLMSSP\0", "ascii").copy(message, 0)
  message.writeUInt32LE(2, 8)
  message.writeUInt32LE(0xe28a8215, 20)
  challenge.copy(message, 24)
  message.writeUInt16LE(targetInfo.length, 40)
  message.writeUInt16LE(targetInfo.length, 42)
  message.writeUInt32LE(48, 44)
  targetInfo.copy(message, 48)
  return message
}

function verifyType3(message: Buffer, challenge: Buffer, options: { username: string; password: string }): boolean {
  const field = (pos: number) => message.subarray(message.readUInt32LE(pos + 4), message.readUInt32LE(pos + 4) + message.readUInt16LE(pos))
  const nt = field(20)
  const domain = field(28).toString("utf16le")
  const user = field(36).toString("utf16le")
  const expected = splitUser(options.username)
  if (user.toLowerCase() !== expected.username.toLowerCase() || nt.length < 48) return false
  const key = ntowfv2(options.password, user, domain)
  const proof = createHmac("md5", key).update(Buffer.concat([challenge, nt.subarray(16)])).digest()
  return proof.equals(nt.subarray(0, 16))
}

export async function startMockEws(options: { username: string; password: string; pageSize?: number; port?: number }): Promise<MockEws> {
  const ntlmChallenges = new WeakMap<object, Buffer>()
  const items: MockItem[] = []
  const faults: Array<{ fault: MockFault; operation?: string }> = []
  const requests: MockEws["requests"] = []
  const expectedAuth = `Basic ${Buffer.from(`${options.username}:${options.password}`).toString("base64")}`
  let counter = 0

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => {
      if (req.method !== "POST" || req.url !== "/EWS/Exchange.asmx") {
        res.writeHead(404).end()
        return
      }
      const authorization = req.headers.authorization ?? ""
      const ntlm = /^NTLM\s+(\S+)$/i.exec(authorization)
      if (ntlm) {
        const message = Buffer.from(ntlm[1] ?? "", "base64")
        const type = message.length >= 12 ? message.readUInt32LE(8) : 0
        if (type === 1) {
          const challenge = randomBytes(8)
          ntlmChallenges.set(req.socket, challenge)
          res.writeHead(401, { "WWW-Authenticate": `NTLM ${mockType2(challenge).toString("base64")}` }).end()
          return
        }
        const challenge = ntlmChallenges.get(req.socket)
        ntlmChallenges.delete(req.socket)
        if (type !== 3 || !challenge || !verifyType3(message, challenge, options)) {
          res.writeHead(401, { "WWW-Authenticate": "NTLM" }).end()
          return
        }
      } else if (authorization !== expectedAuth) {
        res.writeHead(401, { "WWW-Authenticate": ["Negotiate", "NTLM", "Basic"] }).end()
        return
      }
      const body = Buffer.concat(chunks).toString("utf8")
      const operation = body.includes("<m:SyncFolderItems") ? "SyncFolderItems" : body.includes("<m:GetItem") ? "GetItem" : "Unknown"
      const syncState = /<m:SyncState>([^<]*)<\/m:SyncState>/.exec(body)?.[1] ?? null
      requests.push({ operation, syncState })

      const faultIndex = faults.findIndex((entry) => !entry.operation || entry.operation === operation)
      const fault = faultIndex >= 0 ? faults.splice(faultIndex, 1)[0]!.fault : null
      if (fault === "drop") {
        req.socket.destroy()
        return
      }
      if (fault === "http500") {
        res.writeHead(500, { "Content-Type": "text/plain" }).end("Internal Server Error")
        return
      }
      res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" })

      if (operation === "SyncFolderItems") {
        if (fault === "busy") {
          res.end(errorMessage("SyncFolderItemsResponse", "SyncFolderItemsResponseMessage", "ErrorServerBusy", "The server is busy.",
            `<m:MessageXml><t:Value Name="BackOffMilliseconds">50</t:Value></m:MessageXml>`))
          return
        }
        const offset = syncState === null ? 0 : Number(/^s:(\d+)$/.exec(syncState)?.[1] ?? NaN)
        if (fault === "invalidSyncState" || !Number.isInteger(offset)) {
          res.end(errorMessage("SyncFolderItemsResponse", "SyncFolderItemsResponseMessage", "ErrorInvalidSyncStateData", "Invalid sync state."))
          return
        }
        const page = items.slice(offset, offset + (options.pageSize ?? 100))
        const next = offset + page.length
        const creates = page.map((item) => `<t:Create><t:Message><t:ItemId Id="${item.id}" ChangeKey="${item.changeKey}"/></t:Message></t:Create>`).join("")
        res.end(soap(`<m:SyncFolderItemsResponse><m:ResponseMessages><m:SyncFolderItemsResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode><m:SyncState>s:${next}</m:SyncState><m:IncludesLastItemInRange>${next >= items.length}</m:IncludesLastItemInRange><m:Changes>${creates}</m:Changes></m:SyncFolderItemsResponseMessage></m:ResponseMessages></m:SyncFolderItemsResponse>`))
        return
      }
      if (operation === "GetItem") {
        const id = /<t:ItemId Id="([^"]+)"/.exec(body)?.[1]
        const item = items.find((entry) => entry.id === id)
        if (fault === "busy") {
          res.end(errorMessage("GetItemResponse", "GetItemResponseMessage", "ErrorServerBusy", "The server is busy.",
            `<m:MessageXml><t:Value Name="BackOffMilliseconds">50</t:Value></m:MessageXml>`))
          return
        }
        if (!item) {
          res.end(errorMessage("GetItemResponse", "GetItemResponseMessage", "ErrorItemNotFound", "The specified object was not found in the store."))
          return
        }
        res.end(soap(`<m:GetItemResponse><m:ResponseMessages><m:GetItemResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode><m:Items><t:Message><t:MimeContent CharacterSet="UTF-8">${item.mime.toString("base64")}</t:MimeContent><t:ItemId Id="${item.id}" ChangeKey="${item.changeKey}"/><t:DateTimeReceived>${item.receivedAt}</t:DateTimeReceived></t:Message></m:Items></m:GetItemResponseMessage></m:ResponseMessages></m:GetItemResponse>`))
        return
      }
      res.end(soap(`<s:Fault><faultcode>s:Client</faultcode><faultstring>Unsupported</faultstring></s:Fault>`))
    })
  })

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${port}/EWS/Exchange.asmx`,
    addItem(mime, receivedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z")) {
      counter += 1
      const item = { id: `AAMkAD-mock-${String(counter).padStart(4, "0")}=`, changeKey: `CQAAAB-${counter}`, mime: Buffer.from(mime), receivedAt }
      items.push(item)
      return item
    },
    failNext(fault, times = 1, operation) {
      for (let index = 0; index < times; index += 1) faults.push({ fault, operation })
    },
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

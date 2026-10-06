import http from "node:http"
import type { AddressInfo } from "node:net"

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

export async function startMockEws(options: { username: string; password: string; pageSize?: number; port?: number }): Promise<MockEws> {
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
      if (req.headers.authorization !== expectedAuth) {
        res.writeHead(401, { "WWW-Authenticate": "Basic" }).end()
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

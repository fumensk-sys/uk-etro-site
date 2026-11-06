import { createHash, randomUUID } from "node:crypto"
import { createWriteStream } from "node:fs"
import { mkdir, rename, rm, stat } from "node:fs/promises"
import path from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"

// Содержимое вложений: UPLOAD_DIR/mail/<первые два символа sha256>/<sha256>.
// Ни один публичный маршрут эти файлы не отдаёт (docs/CONNECTOR.md, раздел 6).

export type WrittenBlob = { tempPath: string; sha256: string; size: number; head: Uint8Array; overflow: boolean }

export type BlobStore = {
  write(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<WrittenBlob>
  commit(tempPath: string, sha256: string): Promise<string>
  discard(tempPath: string): Promise<void>
}

const HEAD_BYTES = 16

export function createFsBlobStore(rootDirectory: () => string): BlobStore {
  const mailRoot = () => path.join(rootDirectory(), "mail")

  return {
    async write(body, maxBytes) {
      const tempDir = path.join(mailRoot(), "tmp")
      await mkdir(tempDir, { recursive: true, mode: 0o750 })
      const tempPath = path.join(tempDir, `${randomUUID()}.part`)
      const hash = createHash("sha256")
      const head = Buffer.alloc(HEAD_BYTES)
      let size = 0
      let overflow = false
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          if (size < HEAD_BYTES) chunk.copy(head, size, 0, Math.min(chunk.length, HEAD_BYTES - size))
          size += chunk.length
          if (size > maxBytes) {
            overflow = true
            callback(new Error("BLOB_OVERFLOW"))
            return
          }
          hash.update(chunk)
          callback(null, chunk)
        },
      })
      try {
        await pipeline(Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>), meter, createWriteStream(tempPath, { mode: 0o640 }))
      } catch (error) {
        if (!overflow) {
          await rm(tempPath, { force: true })
          throw error
        }
      }
      return { tempPath, sha256: hash.digest("hex"), size, head: head.subarray(0, Math.min(size, HEAD_BYTES)), overflow }
    },

    async commit(tempPath, sha256) {
      if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error("INVALID_SHA256")
      const directory = path.join(mailRoot(), sha256.slice(0, 2))
      await mkdir(directory, { recursive: true, mode: 0o750 })
      const finalPath = path.join(directory, sha256)
      const existing = await stat(finalPath).catch(() => null)
      if (existing) {
        await rm(tempPath, { force: true })
      } else {
        await rename(tempPath, finalPath)
      }
      return `mail/${sha256.slice(0, 2)}/${sha256}`
    },

    async discard(tempPath) {
      await rm(tempPath, { force: true })
    },
  }
}

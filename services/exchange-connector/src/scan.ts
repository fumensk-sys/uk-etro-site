import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

// Антивирусная проверка вложений локально на VM (п. 3.6.8), без публичных сервисов.
// Режим command: консольный сканер с кодами выхода 0 — чисто, 1 — заражено, иное — ошибка
// (clamdscan, а также сканеры Kaspersky и Dr.Web через обёртку с теми же кодами).
// Режим none — только для тестов и отладки: вложения получают NOT_SCANNED и на платформу не уходят.

export type ScanResult = { status: "CLEAN" | "INFECTED" | "ERROR" | "NOT_SCANNED"; engine: string | null; signature: string | null; scannedAt: string | null }
export type Scanner = (content: Buffer, fileName: string) => Promise<ScanResult>

export const notScanned: Scanner = async () => ({ status: "NOT_SCANNED", engine: null, signature: null, scannedAt: null })

export function commandScanner(options: { engine: string; command: string[]; timeoutMs: number; workDir?: string }): Scanner {
  return async (content) => {
    const dir = path.join(options.workDir ?? tmpdir(), "exchange-connector-scan")
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const file = path.join(dir, `${randomUUID()}.bin`)
    await writeFile(file, content, { mode: 0o600 })
    const scannedAt = () => new Date().toISOString()
    try {
      const [program, ...args] = options.command
      const { code, output } = await run(program!, [...args, file], options.timeoutMs)
      if (code === 0) return { status: "CLEAN", engine: options.engine, signature: null, scannedAt: scannedAt() }
      if (code === 1) {
        // clamdscan: "<файл>: <сигнатура> FOUND"
        const signature = /:\s*(.+?)\s+FOUND/.exec(output)?.[1]?.slice(0, 256) ?? null
        return { status: "INFECTED", engine: options.engine, signature, scannedAt: scannedAt() }
      }
      return { status: "ERROR", engine: options.engine, signature: null, scannedAt: scannedAt() }
    } catch {
      return { status: "ERROR", engine: options.engine, signature: null, scannedAt: scannedAt() }
    } finally {
      await rm(file, { force: true })
    }
  }
}

function run(program: string, args: string[], timeoutMs: number): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs })
    let output = ""
    child.stdout.on("data", (chunk: Buffer) => { if (output.length < 65_536) output += chunk.toString("utf8") })
    child.stderr.on("data", () => undefined)
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, output }))
  })
}

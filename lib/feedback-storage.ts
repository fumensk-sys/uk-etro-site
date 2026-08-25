import { appendFile, mkdir } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import { randomUUID } from "node:crypto"

const FORBIDDEN = new Set(["password", "token", "cookie", "authorization", "session"])

function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitize)
  if (!value || typeof value !== "object") return value
  const output: Record<string, unknown> = {}
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN.has(key.toLowerCase())) continue
    output[key] = sanitize(nested)
  }
  return output
}

export async function appendFeedbackRecord(input: {
  directory: string
  record: Record<string, unknown>
  production?: boolean
  now?: () => Date
  randomId?: () => string
}) {
  if ((input.production ?? process.env.NODE_ENV === "production") && !isAbsolute(input.directory)) {
    throw new Error("FEEDBACK_DIR must be absolute")
  }
  const receiptId = input.randomId?.() ?? randomUUID()
  const entry = {
    receiptId,
    receivedAt: (input.now?.() ?? new Date()).toISOString(),
    ...(sanitize(input.record) as Record<string, unknown>),
  }
  await mkdir(input.directory, { recursive: true })
  await appendFile(join(input.directory, "feedback.jsonl"), `${JSON.stringify(entry)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  })
  return { receiptId }
}

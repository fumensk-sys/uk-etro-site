const noStore = { "Cache-Control": "no-store" }

export function ingestJson(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...noStore, ...headers } })
}

export function ingestError(
  status: number,
  code: string,
  error: string,
  options: { details?: unknown; headers?: Record<string, string> } = {},
): Response {
  const body = options.details === undefined ? { error, code } : { error, code, details: options.details }
  return ingestJson(body, status, options.headers)
}

// JSON-запросы API приёма — до 10 МБ. Тело читается потоком и обрывается на лимите, поэтому лимит
// соблюдается и без Content-Length (chunked), независимо от Nginx.
export const MAX_JSON_BYTES = 10 * 1024 * 1024

export async function readJson(
  request: Request,
  maxBytes = MAX_JSON_BYTES,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const tooLarge = () => ({ ok: false as const, response: ingestError(413, "PAYLOAD_TOO_LARGE", "Тело запроса больше допустимого.") })
  const notJson = () => ({ ok: false as const, response: ingestError(400, "VALIDATION_ERROR", "Тело запроса не является JSON.") })
  if (!request.body) return notJson()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined)
      return tooLarge()
    }
    chunks.push(value)
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString("utf8")) }
  } catch {
    return notJson()
  }
}

export function validationError(issues: Array<{ path: (string | number)[]; message: string }>): Response {
  return ingestError(400, "VALIDATION_ERROR", "Запрос не прошёл проверку.", {
    details: issues.slice(0, 20).map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  })
}

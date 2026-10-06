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

export async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, value: await request.json() }
  } catch {
    return { ok: false, response: ingestError(400, "VALIDATION_ERROR", "Тело запроса не является JSON.") }
  }
}

export function validationError(issues: Array<{ path: (string | number)[]; message: string }>): Response {
  return ingestError(400, "VALIDATION_ERROR", "Запрос не прошёл проверку.", {
    details: issues.slice(0, 20).map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  })
}

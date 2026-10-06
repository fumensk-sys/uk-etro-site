// Единый формат ошибки API (контракт платформы, раздел 3):
// { error: "Текст для человека по-русски", code: "MACHINE_CODE", details? }.
// PR-3 добавит сюда помощники badRequest, forbidden, notFound и т. п.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly headers?: Record<string, string>,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  options: { details?: unknown; headers?: Record<string, string> } = {},
): Response {
  const body: Record<string, unknown> = { error: message, code }
  if (options.details !== undefined) body.details = options.details
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...options.headers },
  })
}

export function apiErrorResponse(error: ApiError): Response {
  return errorResponse(error.status, error.code, error.message, {
    details: error.details,
    headers: error.headers,
  })
}

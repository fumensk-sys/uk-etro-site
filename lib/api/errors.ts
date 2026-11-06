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

export const badRequest = (message = "Неверный запрос.", details?: unknown) =>
  new ApiError(400, "BAD_REQUEST", message, details)
export const unauthorized = (message = "Требуется авторизация.") => new ApiError(401, "UNAUTHORIZED", message)
export const forbidden = (message = "Доступ запрещён.", code = "FORBIDDEN") => new ApiError(403, code, message)
export const notFound = (message = "Не найдено.", code = "NOT_FOUND") => new ApiError(404, code, message)
export const conflict = (message: string, code = "CONFLICT", details?: unknown) =>
  new ApiError(409, code, message, details)
export const tooManyRequests = (retryAfterSeconds: number) =>
  new ApiError(429, "RATE_LIMITED", "Слишком много запросов, повторите позже.", undefined, {
    "Retry-After": String(retryAfterSeconds),
  })

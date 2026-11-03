import type { z } from "zod"
import { ApiError } from "./errors"

// Валидация входа zod → 400 VALIDATION_ERROR с перечнем полей (контракт платформы, раздел 3).

function validationError(error: z.ZodError): ApiError {
  return new ApiError(
    400,
    "VALIDATION_ERROR",
    "Проверьте поля запроса.",
    error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  )
}

export async function parseJson<S extends z.ZodTypeAny>(request: Request, schema: S): Promise<z.infer<S>> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    throw new ApiError(400, "VALIDATION_ERROR", "Тело запроса — не JSON.")
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw validationError(parsed.error)
  return parsed.data
}

export function parseQuery<S extends z.ZodTypeAny>(request: Request, schema: S): z.infer<S> {
  const params = Object.fromEntries(new URL(request.url).searchParams)
  const parsed = schema.safeParse(params)
  if (!parsed.success) throw validationError(parsed.error)
  return parsed.data
}

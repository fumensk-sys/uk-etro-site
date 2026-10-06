/**
 * Временная замена платформы «Фундамента» для модуля приборов учёта.
 *
 * Сигнатуры повторяют контракт платформы (stage2/interfaces/01-platform.md):
 * Actor, ApiError и помощники, withAuth, parseJson/parseQuery, пагинация, порт файлов.
 * Роли (lib/role-policy) и журнал (lib/audit/log) уже берутся из платформы (контракт 1.3).
 * Остальное переключается на lib/api/*, lib/access/* и lib/files по мере появления
 * в main, после чего этот файл удаляется.
 */

import { NextResponse } from "next/server"
import { z, type ZodErrorMap, type ZodTypeAny } from "zod"
import { getCapability, type Capability } from "@/lib/capabilities"
import { isProductionRole, type ProductionRole } from "@/lib/role-policy"

export type AppRole = ProductionRole

export function isAppRole(role: string): role is AppRole {
  return isProductionRole(role)
}

export type Actor = {
  id: string
  role: AppRole
  email: string
  firstName: string
  lastName: string
  departmentId: string | null
  sessionId: string
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export function badRequest(code: string, message: string, details?: unknown) {
  return new ApiError(400, code, message, details)
}

export function forbidden(message = "Недостаточно прав для этого действия.", code = "FORBIDDEN", details?: unknown) {
  return new ApiError(403, code, message, details)
}

export function notFound(message = "Не найдено.", code = "NOT_FOUND") {
  return new ApiError(404, code, message)
}

export function conflict(code: string, message: string, details?: unknown) {
  return new ApiError(409, code, message, details)
}

const NO_STORE = { "Cache-Control": "no-store" }

export function json(body: unknown, status = 200): Response {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

let incidentCounter = 0

function incidentId(): string {
  incidentCounter = (incidentCounter + 1) % 1_000_000
  return `${Date.now().toString(36)}-${incidentCounter.toString(36)}`
}

/** Ошибка в едином формате `{ error, code, details? }`; неожиданная — 500 без подробностей наружу. */
export function errorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    const body: Record<string, unknown> = { error: error.message, code: error.code }
    if (error.details !== undefined) body.details = error.details
    return json(body, error.status)
  }
  const id = incidentId()
  const failure = error instanceof Error ? error : new Error(String(error))
  // До lib/logger из «Фундамента»: в журнал — только тип, код и стек без текста сообщения,
  // в котором могут оказаться персональные данные из запроса.
  console.error(
    JSON.stringify({
      level: "error",
      module: "meters",
      incidentId: id,
      name: failure.name,
      code: (failure as { code?: unknown }).code ?? null,
      stack: failure.stack?.split("\n").slice(1, 8).map((line) => line.trim()) ?? [],
    }),
  )
  return json({ error: "Внутренняя ошибка сервера. Повторите попытку позже.", code: "INTERNAL", details: { incidentId: id } }, 500)
}

type RouteContext<P> = { params: Promise<P> }

export type AuthedHandler<P> = (ctx: { request: Request; actor: Actor; params: P }) => Promise<Response>

export type ActorResolver = (request: Request) => Promise<Actor | null>

/**
 * withAuth по контракту платформы: флаг выключен — 404 FEATURE_DISABLED, нет сессии — 401,
 * роль не из списка — 403. Ответ без кеширования, ошибки — в едином формате.
 */
export function createWithAuth(deps: {
  resolveActor: ActorResolver
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
}) {
  return function withAuth<P extends Record<string, string> = Record<string, never>>(
    handler: AuthedHandler<P>,
    options: { roles?: readonly AppRole[]; capability?: Capability } = {},
  ): (request: Request, context: RouteContext<P>) => Promise<Response> {
    return async (request, context) => {
      try {
        if (options.capability && !getCapability(options.capability, deps.env ?? process.env).enabled) {
          return NextResponse.json(
            { error: "FEATURE_DISABLED", feature: options.capability },
            { status: 404, headers: NO_STORE },
          )
        }
        const actor = await deps.resolveActor(request)
        if (!actor) throw new ApiError(401, "UNAUTHORIZED", "Войдите в кабинет, чтобы продолжить.")
        if (options.roles && !options.roles.includes(actor.role)) throw forbidden()
        const params = context?.params ? await context.params : ({} as P)
        return await handler({ request, actor, params })
      } catch (error) {
        return errorResponse(error)
      }
    }
  }
}

const ruErrorMap: ZodErrorMap = (issue, ctx) => {
  switch (issue.code) {
    case z.ZodIssueCode.invalid_type:
      if (issue.received === "undefined" || issue.received === "null") return { message: "Обязательное поле." }
      return { message: "Неверный тип значения." }
    case z.ZodIssueCode.invalid_enum_value:
      return { message: `Допустимые значения: ${issue.options.join(", ")}.` }
    case z.ZodIssueCode.too_small:
      return { message: issue.type === "string" ? "Слишком короткое значение." : "Слишком маленькое значение." }
    case z.ZodIssueCode.too_big:
      return { message: issue.type === "string" ? "Слишком длинное значение." : "Слишком большое значение." }
    case z.ZodIssueCode.unrecognized_keys:
      return { message: `Неизвестные поля: ${issue.keys.join(", ")}.` }
    case z.ZodIssueCode.invalid_union_discriminator:
      return { message: `Допустимые значения: ${issue.options.map(String).join(", ")}.` }
    default:
      return { message: ctx.defaultError === "Invalid input" ? "Неверное значение." : ctx.defaultError }
  }
}

export type ValidationIssue = { path: string; message: string }

function validationError(error: z.ZodError): ApiError {
  const details: ValidationIssue[] = error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }))
  const first = details[0]
  const message = first ? (first.path ? `Поле «${first.path}»: ${first.message}` : first.message) : "Проверьте данные."
  return new ApiError(400, "VALIDATION_ERROR", message, details)
}

export async function parseJson<S extends ZodTypeAny>(request: Request, schema: S): Promise<z.infer<S>> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    throw new ApiError(400, "VALIDATION_ERROR", "Тело запроса должно быть в формате JSON.")
  }
  const result = schema.safeParse(body, { errorMap: ruErrorMap })
  if (!result.success) throw validationError(result.error)
  return result.data
}

export function parseQuery<S extends ZodTypeAny>(request: Request, schema: S): z.infer<S> {
  const params = new URL(request.url).searchParams
  const raw: Record<string, string> = {}
  for (const [key, value] of params) {
    if (!(key in raw)) raw[key] = value
  }
  const result = schema.safeParse(raw, { errorMap: ruErrorMap })
  if (!result.success) throw validationError(result.error)
  return result.data
}

export type Pagination = { page: number; pageSize: number; skip: number; take: number }

export function parsePagination(request: Request): Pagination {
  const params = new URL(request.url).searchParams
  const page = Math.max(1, Math.floor(Number(params.get("page") ?? "1")) || 1)
  const requested = Math.floor(Number(params.get("pageSize") ?? "20")) || 20
  const pageSize = Math.min(100, Math.max(1, requested))
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize }
}


export type PhotoCheck = { ok: true } | { ok: false; code: "PHOTO_UNAVAILABLE" | "PHOTO_NOT_FOUND"; message: string }

/** Фото показаний и замен хранятся в lib/files «Фундамента» (StoredFile, ownerKind "MeterReading"). */
export type PhotoPort = {
  /** Хранилище подключено: только тогда фото обязательны для сотрудника. */
  available: boolean
  checkPhoto(fileId: string, actor: Actor): Promise<PhotoCheck>
  attachPhoto(fileId: string, owner: { ownerKind: string; ownerId: string }, tx?: unknown): Promise<void>
  photoUrl(fileId: string): string
}

export const PHOTO_UNAVAILABLE_MESSAGE = "Загрузка фото станет доступна после подключения хранилища файлов."

export const unavailablePhotos: PhotoPort = {
  available: false,
  async checkPhoto() {
    return { ok: false, code: "PHOTO_UNAVAILABLE", message: PHOTO_UNAVAILABLE_MESSAGE }
  },
  async attachPhoto() {},
  photoUrl(fileId) {
    return `/api/files/${encodeURIComponent(fileId)}`
  },
}

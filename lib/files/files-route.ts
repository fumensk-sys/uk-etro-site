import type { Actor } from "@/lib/api/with-auth"
import { decideAccess as decideProductionAccess, type AccessDecision } from "@/lib/access/policy"
import { audit } from "@/lib/audit/log"
import { readSessionFromRequest } from "@/lib/auth/session-service"
import { prisma } from "@/lib/prisma"
import { isProductionRole } from "@/lib/role-policy"
import { consumeRateLimit, getClientAddress, RATE_LIMITS } from "@/lib/security/request-security"
import { serveStoredFile } from "./serve"
import { readStoredFileBytes, type StoredFileRecord } from "./store"
import { canHaveThumbnail, ensureThumbnail, THUMB_VARIANT } from "./thumbnails"

// GET /api/files/<id> (контракт платформы, раздел 6). PUBLIC — всем; PRIVATE — после проверки
// права download на объект-владелец (assertCanAccess). Файл без владельца видят загрузивший и ADMIN.
// Невидимый файл отвечает 404, как несуществующий.

type FileActor = Pick<Actor, "id" | "role" | "departmentId">

export type FileRouteDeps = {
  loadActor?: (request: Request) => Promise<FileActor | null>
  findFile?: (id: string) => Promise<StoredFileRecord | null>
  decideAccess?: (actor: FileActor, target: { kind: string; id: string; action: string }) => Promise<AccessDecision>
  isRequestPhotoFile?: (file: StoredFileRecord) => Promise<boolean>
  readBytes?: typeof readStoredFileBytes
  ensureThumbnail?: (file: StoredFileRecord) => Promise<StoredFileRecord | null>
  audit?: typeof audit
  consumeRateLimit?: typeof consumeRateLimit
}

/** Владельцы файлов, скачивание которых пишется в AuditLog (ТЗ 2.4, протокол безопасности). */
export const SENSITIVE_OWNER_KINDS: ReadonlySet<string> = new Set(["leaseContract", "counterparty", "paidWork"])

async function loadSessionActor(request: Request): Promise<FileActor | null> {
  const principal = await readSessionFromRequest(request)
  if (!principal) return null
  const user = await prisma.user.findUnique({
    where: { id: principal.userId },
    select: { id: true, role: true, departmentId: true, isActive: true },
  })
  if (!user || !user.isActive || !isProductionRole(user.role)) return null
  return { id: user.id, role: user.role, departmentId: user.departmentId }
}

function notFound() {
  return Response.json({ error: "Файл не найден.", code: "NOT_FOUND" }, { status: 404, headers: { "Cache-Control": "no-store" } })
}

async function defaultIsRequestPhotoFile(file: StoredFileRecord): Promise<boolean> {
  if (file.purpose?.startsWith("employee-")) return true
  const candidateIds = [file.id]
  const variantOfId = (file as StoredFileRecord & { variantOfId?: string | null }).variantOfId
  if (variantOfId) candidateIds.push(variantOfId)
  const row = await prisma.requestPhoto.findFirst({
    where: { fileId: { in: candidateIds } },
    select: { id: true },
  })
  return Boolean(row)
}

export function createFileHandlers(deps: FileRouteDeps = {}) {
  const findFile = deps.findFile ?? ((id: string) => prisma.storedFile.findUnique({ where: { id } }))
  async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
    const { id } = await context.params
    const file = id ? await findFile(id) : null
    if (!file || file.status !== "READY") return notFound()
    let actor: FileActor | null = null
    if (file.visibility !== "PUBLIC") {
      actor = await (deps.loadActor ?? loadSessionActor)(request)
      if (!actor) return notFound()
      const limited = await (deps.consumeRateLimit ?? consumeRateLimit)({
        ...RATE_LIMITS.fileDownload,
        key: `${actor.id}|${getClientAddress(request) ?? "unknown"}`,
      })
      if (!limited.allowed) {
        return Response.json(
          { error: "Слишком много скачиваний, повторите позже.", code: "RATE_LIMITED" },
          { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(limited.retryAfterSeconds) } },
        )
      }
      if (!file.ownerId) {
        if (actor.role !== "ADMIN" && actor.id !== file.uploadedById) return notFound()
      } else {
        // Обратная совместимость для существующих записей БД (SEC-05 ч. 1): исторические RequestPhoto
        // лежат с ownerKind "request" и purpose "employee-*" (или привязкой в RequestPhoto).
        let effectiveOwnerKind = file.ownerKind
        if (file.ownerKind === "request") {
          if (file.purpose?.startsWith("employee-")) {
            effectiveOwnerKind = "requestPhoto"
          } else if (actor.role === "TENANT" && (await (deps.isRequestPhotoFile ?? defaultIsRequestPhotoFile)(file))) {
            effectiveOwnerKind = "requestPhoto"
          }
        }
        const decision = await (deps.decideAccess ?? decideProductionAccess)(actor, {
          kind: effectiveOwnerKind,
          id: file.ownerId,
          action: "download",
        })
        if (decision === "not_found") return notFound()
        if (decision === "forbidden") {
          return Response.json(
            { error: "Недостаточно прав для скачивания файла.", code: "FORBIDDEN" },
            { status: 403, headers: { "Cache-Control": "no-store" } },
          )
        }
      }
    }
    // ?variant=thumb — уменьшенная копия того же файла: права уже проверены по оригиналу (ТЗ 3.2.4).
    const searchParams = new URL(request.url).searchParams
    const variant = searchParams.get("variant")
    const inlineParam = searchParams.get("inline")
    const disposition =
      inlineParam === "1" || inlineParam === "true"
        ? "inline"
        : inlineParam === "0" || inlineParam === "false"
          ? "attachment"
          : undefined
    // Договоры, сканы 1С и финансовые документы платных работ: каждое скачивание — в журнал аудита.
    if (variant === null && actor && SENSITIVE_OWNER_KINDS.has(file.ownerKind)) {
      await (deps.audit ?? audit)({
        actorId: actor.id,
        action: "file.download",
        entity: "StoredFile",
        entityId: file.id,
        after: { ownerKind: file.ownerKind, ownerId: file.ownerId, purpose: file.purpose },
      }).catch(() => undefined)
    }
    if (variant !== null) {
      if (variant !== THUMB_VARIANT || !canHaveThumbnail(file.mime)) return notFound()
      const thumb = await (deps.ensureThumbnail ?? ensureThumbnail)(file)
      if (thumb) return serveStoredFile(thumb, { readBytes: deps.readBytes, disposition: "inline" })
      return serveStoredFile(file, { readBytes: deps.readBytes, disposition })
    }
    return serveStoredFile(file, { readBytes: deps.readBytes, disposition })
  }
  return { GET }
}

export const { GET } = createFileHandlers()

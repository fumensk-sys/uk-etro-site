import type { Actor } from "@/lib/api/with-auth"
import { decideAccess as decideProductionAccess, type AccessDecision } from "@/lib/access/policy"
import { audit } from "@/lib/audit/log"
import { readSessionFromRequest } from "@/lib/auth/session-service"
import { prisma } from "@/lib/prisma"
import { isProductionRole } from "@/lib/role-policy"
import { consumeRateLimit, getClientAddress, RATE_LIMITS } from "@/lib/security/request-security"
import { SENSITIVE_OWNER_KINDS } from "./files-route"
import { resolveStoragePath, type StoredFileRecord } from "./store"
import {
  parsePreviewQuery,
  pdfPreviewMetaResponse,
  pdfPreviewPageResponse,
  probePdfPreview,
  renderPdfPreviewPage,
  type PdfPreviewDeps,
} from "./pdf-preview"

// GET /api/files/[id]/preview — серверный постраничный предпросмотр PDF в WebP для мобильных.
// Те же правила доступа, что и у GET /api/files/[id] (сессия + decideAccess на объект-владелец).
// Невидимый или не-PDF файл отвечает 404, чтобы не раскрывать существование чужого id.

type FileActor = Pick<Actor, "id" | "role" | "departmentId">

export type FilePreviewRouteDeps = {
  loadActor?: (request: Request) => Promise<FileActor | null>
  findFile?: (id: string) => Promise<StoredFileRecord | null>
  decideAccess?: (actor: FileActor, target: { kind: string; id: string; action: string }) => Promise<AccessDecision>
  consumeRateLimit?: typeof consumeRateLimit
  resolvePath?: (storageKey: string) => string
  audit?: typeof audit
  preview?: PdfPreviewDeps
}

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

export function createFilePreviewHandlers(deps: FilePreviewRouteDeps = {}) {
  const findFile = deps.findFile ?? ((id: string) => prisma.storedFile.findUnique({ where: { id } }))
  const resolvePath = deps.resolvePath ?? resolveStoragePath

  async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
    const actor = await (deps.loadActor ?? loadSessionActor)(request)
    if (!actor) return notFound()

    const { id } = await context.params
    const file = id ? await findFile(id) : null
    if (!file || file.status !== "READY") return notFound()
    if (file.mime.split(";")[0]!.trim().toLowerCase() !== "application/pdf") return notFound()

    const limited = await (deps.consumeRateLimit ?? consumeRateLimit)({
      ...RATE_LIMITS.fileDownload,
      key: `${actor.id}|${getClientAddress(request) ?? "unknown"}`,
    })
    if (!limited.allowed) {
      return Response.json(
        { error: "Слишком много запросов предпросмотра, повторите позже.", code: "RATE_LIMITED" },
        { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(limited.retryAfterSeconds) } },
      )
    }

    if (file.visibility !== "PUBLIC") {
      if (!file.ownerId) {
        if (actor.role !== "ADMIN" && actor.id !== file.uploadedById) return notFound()
      } else {
        const decision = await (deps.decideAccess ?? decideProductionAccess)(actor, {
          kind: file.ownerKind,
          id: file.ownerId,
          action: "download",
        })
        if (decision === "not_found") return notFound()
        if (decision === "forbidden") {
          return Response.json(
            { error: "Недостаточно прав для просмотра файла.", code: "FORBIDDEN" },
            { status: 403, headers: { "Cache-Control": "no-store" } },
          )
        }
      }
    }

    const query = parsePreviewQuery(new URL(request.url))
    if (query.mode === "invalid") {
      return Response.json({ error: query.error, code: "BAD_REQUEST" }, { status: 400, headers: { "Cache-Control": "no-store" } })
    }

    let pdfPath: string
    try {
      pdfPath = resolvePath(file.storageKey)
    } catch {
      return notFound()
    }

    if (
      SENSITIVE_OWNER_KINDS.has(file.ownerKind) &&
      (query.mode === "meta" || (query.mode === "page" && query.page === 1))
    ) {
      await (deps.audit ?? audit)({
        actorId: actor.id,
        action: "file.preview",
        entity: "StoredFile",
        entityId: file.id,
        after: {
          ownerKind: file.ownerKind,
          ownerId: file.ownerId,
          purpose: file.purpose,
          mode: query.mode,
          page: query.mode === "page" ? query.page : null,
        },
      }).catch(() => undefined)
    }

    if (query.mode === "meta") {
      const meta = await probePdfPreview(pdfPath, deps.preview)
      return pdfPreviewMetaResponse(meta)
    }

    const rendered = await renderPdfPreviewPage(
      { pdfPath, sha256: file.sha256, page: query.page },
      deps.preview,
    )
    return pdfPreviewPageResponse(rendered)
  }

  return { GET }
}

export const { GET } = createFilePreviewHandlers()

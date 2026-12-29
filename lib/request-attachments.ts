import path from "node:path"
import { NextResponse } from "next/server"
import { requireCapability } from "@/lib/route-guards"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { readStoredFile } from "@/lib/file-storage"
import { canSeeRequest, loadRequestScope, type RequestScope } from "@/lib/access/requests"
import { fileResponseHeaders, resolveServedMime } from "@/lib/files/serve"
import { readStoredFileBytes } from "@/lib/files/store"

const noStore = { "Cache-Control": "no-store" }

export function getRequestAttachmentUrl(requestId: string, attachmentId: string): string {
  return `/api/requests/${requestId}/attachments/${attachmentId}`
}

export function extractStoredFileId(rawUrl: string): string | null {
  const match = /^\/api\/files\/([^/?#]+)/.exec(rawUrl)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

export type RequestAttachmentActor = { id: string; role: string; departmentId?: string | null } | null

export type RequestMeta = {
  id: string
  authorId: string
  assignedToId?: string | null
  departmentId?: string | null
  type?: string
  assignedTo?: { departmentId: string | null } | null
  status?: string
  paidWorkStatus?: string
  isPlanned: boolean
  premise?: {
    building?: {
      landlordId?: string | null
    } | null
  } | null
}

export type AttachmentMeta = {
  id: string
  requestId: string
  fileUrl: string
  fileName: string
}

export type StoredFileResult = {
  buffer: Buffer
  size: number
  contentType: string
}

export type RequestAttachmentDeps = {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  requireUser?: (request: Request) => Promise<RequestAttachmentActor>
  findRequest?: (requestId: string) => Promise<RequestMeta | null>
  findAttachment?: (requestId: string, attachmentId: string) => Promise<AttachmentMeta | null>
  readStoredFile?: (filename: string) => Promise<StoredFileResult | null>
  readPlatformFile?: (fileId: string) => Promise<StoredFileResult | null>
  loadScope?: (actor: { id: string; role: string; departmentId: string | null }) => Promise<RequestScope>
}

// Видимость — общее правило lib/access/requests.ts. Без scope — правило линии Этапа 1
// (персонал видит все заявки), им пользуются только старые тесты.
export function canActorAccessRequest(
  actor: { id: string; role: string; departmentId?: string | null },
  request: RequestMeta,
  scope: RequestScope = { managedDepartmentIds: [], narrowEmployees: false },
): boolean {
  return canSeeRequest(
    { id: actor.id, role: actor.role, departmentId: actor.departmentId ?? null },
    {
      authorId: request.authorId,
      assignedToId: request.assignedToId ?? null,
      departmentId: request.departmentId ?? null,
      type: request.type,
      assignedTo: request.assignedTo,
      isPlanned: request.isPlanned,
      status: request.status,
      paidWorkStatus: request.paidWorkStatus,
      premise: request.premise,
    },
    scope,
  )
}

export function createRequestAttachmentHandlers(deps?: RequestAttachmentDeps) {
  const env = deps?.env
  const requireUser = deps?.requireUser ?? ((req: Request) => requireCurrentUser(req))
  const findRequest =
    deps?.findRequest ??
    (async (requestId: string) => {
      return prisma.request.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          authorId: true,
          assignedToId: true,
          departmentId: true,
          type: true,
          assignedTo: { select: { departmentId: true } },
          status: true,
          paidWorkStatus: true,
          isPlanned: true,
          premise: {
            select: {
              building: {
                select: {
                  landlordId: true,
                },
              },
            },
          },
        },
      })
    })
  const findAttachment =
    deps?.findAttachment ??
    (async (requestId: string, attachmentId: string) => {
      return prisma.requestAttachment.findFirst({
        where: { id: attachmentId, requestId },
        select: {
          id: true,
          requestId: true,
          fileUrl: true,
          fileName: true,
        },
      })
    })
  const readFile =
    deps?.readStoredFile ??
    (async (filename: string) => {
      try {
        return await readStoredFile(filename)
      } catch {
        return null
      }
    })
  const readPlatformFile =
    deps?.readPlatformFile ??
    (async (fileId: string): Promise<StoredFileResult | null> => {
      try {
        const row = await prisma.storedFile.findUnique({
          where: { id: fileId },
          select: { storageKey: true, mime: true, status: true },
        })
        if (!row || row.status !== "READY") return null
        const buffer = await readStoredFileBytes(row)
        if (!buffer) return null
        return {
          buffer,
          size: buffer.byteLength,
          contentType: resolveServedMime(row.mime, buffer),
        }
      } catch {
        return null
      }
    })

  async function GET(
    request: Request,
    context: { params: Promise<{ id: string; attachmentId: string }> },
  ): Promise<NextResponse> {
    const disabled = requireCapability("helpdesk", env)
    if (disabled) return disabled

    const user = await requireUser(request)
    if (!user) {
      return NextResponse.json(
        { error: "Требуется авторизация." },
        { status: 401, headers: noStore },
      )
    }

    const { id: requestId, attachmentId } = await context.params
    if (!requestId || !attachmentId) {
      return NextResponse.json(
        { error: "Некорректные параметры запроса." },
        { status: 400, headers: noStore },
      )
    }

    const req = await findRequest(requestId)
    if (!req) {
      return NextResponse.json(
        { error: "Заявка не найдена." },
        { status: 404, headers: noStore },
      )
    }

    // Невидимую заявку не раскрываем: 404, как для несуществующей (контракт платформы, раздел 4).
    const actor = { id: user.id, role: user.role, departmentId: user.departmentId ?? null }
    const scope = await (deps?.loadScope ?? loadRequestScope)(actor)
    if (!canActorAccessRequest(actor, req, scope)) {
      return NextResponse.json(
        { error: "Заявка не найдена." },
        { status: 404, headers: noStore },
      )
    }

    const attachment = await findAttachment(requestId, attachmentId)
    if (!attachment) {
      return NextResponse.json(
        { error: "Вложение не найдено." },
        { status: 404, headers: noStore },
      )
    }

    const storedFileId = extractStoredFileId(attachment.fileUrl)
    let file: StoredFileResult | null = null
    if (storedFileId && (!deps?.readStoredFile || deps.readPlatformFile)) {
      file = await readPlatformFile(storedFileId)
    } else {
      const cleanUrl = attachment.fileUrl.split(/[?#]/, 1)[0] ?? attachment.fileUrl
      const filename = path.basename(cleanUrl)
      if (!filename || filename === "." || filename === "/") {
        return NextResponse.json(
          { error: "Файл не найден." },
          { status: 404, headers: noStore },
        )
      }
      file = await readFile(filename)
    }
    if (!file) {
      return NextResponse.json(
        { error: "Файл не найден." },
        { status: 404, headers: noStore },
      )
    }

    // Те же заголовки, что у файлов платформы: имя вложения, nosniff и песочница, поэтому документ
    // арендатора не откроется на сайте как страница (замечание чата 7 к #18).
    return new NextResponse(file.buffer, {
      status: 200,
      headers: fileResponseHeaders({ mime: file.contentType, size: file.size, originalName: attachment.fileName }),
    })
  }

  return { GET }
}

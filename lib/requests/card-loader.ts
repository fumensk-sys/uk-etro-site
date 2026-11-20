import { loadRequestScope, requestWhereForScope } from "@/lib/access/requests"
import { prisma } from "@/lib/prisma"
import { serializeRequest } from "@/lib/request-serializers"
import { requestCardPermissions, requestHistory, requestPaidWork, requestResult } from "@/lib/requests/card"

// Карточка заявки для GET /api/requests/[id] и ответов на действия с ней: заявка, история статусов,
// результат и доступные открывшему действия. Невидимая заявка — null (маршрут отвечает 404).

export type CardViewer = { id: string; role: string; departmentId: string | null }

const userSelect = { id: true, firstName: true, lastName: true, email: true, role: true } as const

const cardInclude = {
  author: { select: userSelect },
  assignedTo: { select: userSelect },
  premise: { include: { building: { select: { id: true, name: true, address: true } } } },
  comments: { include: { user: { select: userSelect } }, orderBy: { createdAt: "asc" } },
  attachments: { orderBy: { createdAt: "asc" } },
} as const

export async function loadRequestCard(id: string, viewer: CardViewer, env: NodeJS.ProcessEnv = process.env) {
  const scope = await loadRequestScope(viewer, { env })
  const found = await prisma.request.findFirst({
    where: { AND: [{ id }, requestWhereForScope(viewer, scope)] },
    include: cardInclude,
  })
  if (!found) return null
  const events = await prisma.requestEvent.findMany({
    where: { requestId: id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, action: true, fromStatus: true, toStatus: true, payload: true, createdAt: true },
  })
  const permissions = requestCardPermissions({ request: found, actor: viewer, scope, env })
  return {
    ...serializeRequest(found),
    history: requestHistory(events),
    result: requestResult(found, events),
    permissions,
    // Состояние платных работ — только тем, кто ими управляет; арендатор и мастер видят статус заявки.
    paidWork: permissions.canManagePaidWork ? requestPaidWork(found) : null,
  }
}

export type RequestCard = NonNullable<Awaited<ReturnType<typeof loadRequestCard>>>

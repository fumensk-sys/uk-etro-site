import { prisma } from "@/lib/prisma"
import { registerResource } from "../policy"
import { canManageRequest, canSeeRequest, loadRequestScope } from "../requests"

// Виды объектов платформы (чат 1). Заявка: видимость по lib/access/requests.ts.
// Модули добавляют проверки переходов через registerTransitionGuard, а не здесь.
registerResource("request", async (actor, id, action) => {
  const request = await prisma.request.findUnique({
    where: { id },
    select: {
      authorId: true,
      assignedToId: true,
      departmentId: true,
      type: true,
      assignedTo: { select: { departmentId: true } },
      isPlanned: true,
      status: true,
      paidWorkStatus: true,
      premise: { select: { building: { select: { landlordId: true } } } },
    },
  })
  if (!request) return "not_found"
  const scope = await loadRequestScope(actor)
  if (!canSeeRequest(actor, request, scope)) return "not_found"
  if (action === "view" || action === "download" || action === "comment" || action === "transition") return "allow"
  if (action === "assign" || action === "update") return canManageRequest(actor, request, scope) ? "allow" : "forbidden"
  return actor.role === "ADMIN" ? "allow" : "forbidden"
})

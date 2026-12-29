import { prisma } from "@/lib/prisma"
import { isStaffRole } from "@/lib/role-policy"
import { registerResource, type AccessAction, type AccessActor, type AccessDecision } from "../policy"
import { canManageRequest, canSeeRequest, loadRequestScope } from "../requests"

// Виды объектов платформы (чат 1). Заявка: видимость по lib/access/requests.ts.
// Модули добавляют проверки переходов через registerTransitionGuard, а не здесь.
async function decideRequestAccess(actor: AccessActor, id: string, action: AccessAction): Promise<AccessDecision> {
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
}

registerResource("request", decideRequestAccess)

// Служебные фото мастера («до», «после») и рукописная подпись принимающего (RequestPhoto, SEC-05 ч. 1):
// закрыты от TENANT (404), доступны только персоналу УК с доступом к заявке.
registerResource("requestPhoto", async (actor, id, action) => {
  if (!isStaffRole(actor.role)) return "not_found"
  return decideRequestAccess(actor, id, action)
})

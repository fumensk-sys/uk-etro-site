// Виды объектов модуля <inquiries>. Вложения обращения лежат в StoredFile (ownerKind "inquiry", ownerId — id обращения)
// и скачиваются через /api/files/<id>: видит тот, кто видит обращение (lib/inquiries/access.ts). Заявитель без входа
// и роли вне персонала получают 404, как для несуществующего файла.
import { prisma } from "@/lib/prisma"
import { canViewInquiry } from "@/lib/inquiries/access"
import { managedDepartmentIds } from "../departments"
import { registerResource } from "../policy"

const READ_ACTIONS = new Set(["view", "download"])

registerResource("inquiry", async (actor, id, action) => {
  const inquiry = await prisma.lead.findUnique({ where: { id }, select: { assigneeId: true, departmentId: true } })
  if (!inquiry) return "not_found"
  const managed = actor.role === "DEPT_HEAD" ? await managedDepartmentIds(actor) : []
  if (!canViewInquiry({ id: actor.id, role: actor.role, departmentId: actor.departmentId, managedDepartmentIds: managed }, inquiry)) {
    return "not_found"
  }
  return READ_ACTIONS.has(action) ? "allow" : actor.role === "ADMIN" ? "allow" : "forbidden"
})

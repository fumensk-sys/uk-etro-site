// Реестр договоров и контрагентов из 1С (ТЗ 3.8; модели LeaseContract, Counterparty, ExternalDocument).
// Видят и скачивают сканы: ADMIN и договорной отдел (CONTRACT_OFFICER). Мастер и руководители других
// подразделений — нет (ТЗ 2.4: финансовые документы не открываются по назначению заявки).
// Арендатор импортированные сканы не видит: публикация в кабинет — отдельное действие сотрудника (ТЗ 3.6.5).
// Ответ «not_found» вместо «forbidden» — объект не раскрывается.
import { prisma } from "@/lib/prisma"
import { registerResource, type AccessActor, type AccessAction, type AccessDecision } from "../policy"

const CONTRACT_ROLES = new Set(["ADMIN", "CONTRACT_OFFICER"])
const READ_ACTIONS = new Set<AccessAction>(["view", "download", "search", "export"])

export async function decide(actor: AccessActor, exists: () => Promise<boolean>, action: AccessAction): Promise<AccessDecision> {
  if (!CONTRACT_ROLES.has(actor.role)) return "not_found"
  if (!(await exists())) return "not_found"
  if (actor.role === "ADMIN") return "allow"
  return READ_ACTIONS.has(action) ? "allow" : "forbidden"
}

registerResource("leaseContract", (actor, id, action) =>
  decide(actor, async () => Boolean(await prisma.leaseContract.findUnique({ where: { id }, select: { id: true } })), action),
)

registerResource("counterparty", (actor, id, action) =>
  decide(actor, async () => Boolean(await prisma.counterparty.findUnique({ where: { id }, select: { id: true } })), action),
)

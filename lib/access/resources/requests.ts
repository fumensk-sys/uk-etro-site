// Виды объектов модуля «requests». Владелец: чаты 2 и 3.
// Регистрация: registerResource("<вид>", async (actor, id, action) => "allow" | "forbidden" | "not_found")
// из "@/lib/access/policy" (контракт платформы, раздел 4).
import { getCapability } from "@/lib/capabilities"
import { PAID_WORK_FILE_OWNER } from "@/lib/paid-works/documents"
import { isPaidWorkOfficer } from "@/lib/paid-works/workflow"
import { prisma } from "@/lib/prisma"
import { registerResource } from "../policy"

// Документы платных работ (чат 2, ТЗ 3.4.2–3.4.3): id — согласование PaidWorkApproval. Финансовые
// вложения видят только ADMIN и CONTRACT_OFFICER; исполнителю, арендатору и всем, пока модуль
// выключен, файл не существует (404), как и чужие файлы.
registerResource(PAID_WORK_FILE_OWNER, async (actor, id) => {
  if (!getCapability("paidWorks").enabled || !isPaidWorkOfficer(actor.role)) return "not_found"
  const approval = await prisma.paidWorkApproval.findUnique({ where: { id }, select: { id: true } })
  return approval ? "allow" : "not_found"
})

// Виды объектов модуля «mail». Источник: ТЗ 3.6.4–3.6.5.
// Письма и вложения — только уполномоченные сотрудники (ADMIN, договорной отдел); остальным объект
// не раскрывается (not_found). Привязка письма к арендатору не открывает ему доступ.
import { prisma } from "@/lib/prisma"
import { canReadMail } from "@/lib/mail/read/service"
import { registerResource } from "../policy"

registerResource("mailMessage", async (actor, id) => {
  if (!canReadMail(actor.role)) return "not_found"
  const exists = await prisma.mailMessage.findFirst({ where: { id, state: "COMPLETE" }, select: { id: true } })
  return exists ? "allow" : "not_found"
})

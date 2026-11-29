import { prisma } from "@/lib/prisma"
import { TRIAGE_QUEUE } from "./service"

/** Размер очереди ручного разбора для значка в меню; при сбое базы значок просто не показывается. */
export async function countMailQueue(): Promise<number> {
  try {
    return await prisma.mailMessage.count({ where: { state: "COMPLETE", triageStatus: { in: TRIAGE_QUEUE } } })
  } catch {
    return 0
  }
}

/** Задача сопоставления писем с контрагентами (ТЗ 3.6.3–3.6.4): идемпотентна, разбирает только PENDING. */
import { getCapability } from "@/lib/capabilities"
import { prisma } from "@/lib/prisma"
import { registerJob } from "@/lib/scheduler/registry"
import { matchPendingMessages } from "./matching"

export function registerMailJobs() {
  registerJob({
    key: "mail.match",
    description: "Сопоставление принятых писем с контрагентами; неоднозначные — в очередь ручного разбора",
    schedule: { every: "1m" },
    timeoutMs: 4 * 60_000,
    run: async () => {
      if (!getCapability("mail").enabled) return { skipped: "mail выключен" }
      return matchPendingMessages(prisma)
    },
  })
}

/**
 * Обслуживание машинного контура: устаревшие nonce подписанных запросов (окно ±5 минут) удаляются,
 * чтобы таблица MachineNonce не росла. Повтор старого запроса отсекает проверка времени.
 */
import { prisma } from "@/lib/prisma"
import { registerJob } from "@/lib/scheduler/registry"

export function registerMachineJobs() {
  registerJob({
    key: "connector.nonce-prune",
    description: "Удаление устаревших nonce подписанных запросов LAN-шлюза",
    schedule: { every: "30m" },
    run: async ({ now }) => {
      const result = await prisma.machineNonce.deleteMany({ where: { expiresAt: { lt: now } } })
      return { deleted: result.count }
    },
  })
}

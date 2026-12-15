/**
 * Фоновая синхронизация документов ЭДО СБИС через единый планировщик платформы.
 * Выполняется только при включённом UKETRO_FEATURE_EDO_SBIS=true и SBIS_API_MODE=live.
 */
import { getCapability } from "@/lib/capabilities"
import { prisma } from "@/lib/prisma"
import { registerJob } from "@/lib/scheduler/registry"
import { resolveSbisMode } from "./config"
import { getSbisClient } from "./factory"
import { EdoSyncConflictError, syncSbisDocuments } from "./sync"

export function registerEdoJobs() {
  registerJob({
    key: "edo.sbis.sync",
    description: "Инкрементальная синхронизация документов и статусов ЭДО СБИС (СБИС.СписокИзменений)",
    schedule: { every: "15m" },
    timeoutMs: 5 * 60_000,
    run: async () => {
      if (!getCapability("edoSbis").enabled) {
        return { skipped: "флаг UKETRO_FEATURE_EDO_SBIS выключен" }
      }
      if (resolveSbisMode() !== "live") {
        return { skipped: "SBIS_API_MODE не в режиме live" }
      }
      const client = getSbisClient()
      if (!client) {
        return { skipped: "клиент СБИС не настроен" }
      }
      try {
        return await syncSbisDocuments(prisma, client)
      } catch (error) {
        if (error instanceof EdoSyncConflictError) {
          return { skipped: "синхронизация уже выполняется" }
        }
        throw error
      }
    },
  })
}

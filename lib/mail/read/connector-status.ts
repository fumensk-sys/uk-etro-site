/**
 * Состояние Exchange-коннектора для панели администратора (ТЗ 3.6.10): последние heartbeat и ошибки, которые
 * коннектор присылает в /api/ingest/v1, и вложения, не прошедшие приём (карантин и отказ). Только чтение;
 * отдельного HTTP-API у платформы для панели нет, страница читает таблицы на сервере.
 */
import type { PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"

export type ConnectorSnapshot = {
  generatedAt: string
  heartbeats: Array<{
    connectorId: string
    version: string
    status: "OK" | "DEGRADED" | "STOPPING"
    startedAt: string
    sentAt: string
    receivedAt: string
    lastSuccessAt: string | null
    queue: { pending: number; uncertain: number; failed: number; quarantined: number }
    sources: Array<{ key: string; kind: string; lastSyncAt: string | null; lastErrorCode: string | null }>
  }>
  errors: Array<{
    id: string
    connectorId: string
    stage: string
    code: string
    message: string
    sourceKey: string | null
    attempts: number
    occurredAt: string
    resolvedAt: string | null
  }>
  openErrors: number
  quarantine: {
    total: number
    items: Array<{ id: string; fileName: string; state: string; reason: string | null; scanStatus: string; createdAt: string; messageId: string; subject: string }>
  }
  lastMessageAt: string | null
}

function sourcesOf(value: unknown): ConnectorSnapshot["heartbeats"][number]["sources"] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return []
    const row = item as Record<string, unknown>
    if (typeof row.key !== "string") return []
    return [
      {
        key: row.key,
        kind: typeof row.kind === "string" ? row.kind : "",
        lastSyncAt: typeof row.lastSyncAt === "string" ? row.lastSyncAt : null,
        lastErrorCode: typeof row.lastErrorCode === "string" ? row.lastErrorCode : null,
      },
    ]
  })
}

/** Порог «нет сигнала» по умолчанию и предел настройки: heartbeat приходит раз в минуту (docs/CONNECTOR.md). */
export const DEFAULT_CONNECTOR_STALE_MINUTES = 5
export const MAX_CONNECTOR_STALE_MINUTES = 24 * 60

export type ConnectorStatus = ConnectorSnapshot & {
  /** Порог «нет сигнала» в минутах, с которым посчитан ответ. */
  staleMinutes: number
  /** Коннекторы без свежего сигнала на момент ответа. */
  stalledConnectorIds: string[]
}

/** Порог из настройки окружения/запроса; некорректное значение заменяется умолчанием. */
export function resolveConnectorStaleMinutes(
  raw: unknown,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): number {
  const candidates = [raw, env.CONNECTOR_STALE_MINUTES]
  for (const candidate of candidates) {
    const value = Number(candidate)
    if (Number.isInteger(value) && value >= 1 && value <= MAX_CONNECTOR_STALE_MINUTES) return value
  }
  return DEFAULT_CONNECTOR_STALE_MINUTES
}

/** Снимок коннектора с вычисленным порогом «нет сигнала»: страница и API отдают одно и то же. */
export async function readConnectorStatus(
  options: { db?: PrismaClient; now?: Date; staleMinutes?: number } = {},
): Promise<ConnectorStatus> {
  const now = options.now ?? new Date()
  const snapshot = await readConnectorSnapshot(options.db ?? prisma, now)
  const staleMinutes = resolveConnectorStaleMinutes(options.staleMinutes)
  const cutoff = now.getTime() - staleMinutes * 60_000
  return {
    ...snapshot,
    staleMinutes,
    stalledConnectorIds: snapshot.heartbeats
      .filter((heartbeat) => Date.parse(heartbeat.receivedAt) < cutoff)
      .map((heartbeat) => heartbeat.connectorId),
  }
}

export async function readConnectorSnapshot(db: PrismaClient = prisma, now: Date = new Date()): Promise<ConnectorSnapshot> {
  const quarantineWhere = { OR: [{ state: { in: ["QUARANTINED", "REJECTED"] as Array<"QUARANTINED" | "REJECTED"> } }, { scanStatus: "INFECTED" as const }] }
  const [heartbeats, errors, openErrors, quarantineTotal, quarantine, lastMessage] = await Promise.all([
    db.connectorHeartbeat.findMany({ orderBy: { receivedAt: "desc" }, take: 10 }),
    db.connectorError.findMany({ orderBy: [{ resolvedAt: { sort: "asc", nulls: "first" } }, { occurredAt: "desc" }], take: 20 }),
    db.connectorError.count({ where: { resolvedAt: null } }),
    db.mailAttachment.count({ where: quarantineWhere }),
    db.mailAttachment.findMany({
      where: quarantineWhere,
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, fileName: true, state: true, reason: true, scanStatus: true, createdAt: true, message: { select: { id: true, subject: true } } },
    }),
    db.mailMessage.findFirst({ where: { state: "COMPLETE" }, orderBy: { receivedAt: "desc" }, select: { receivedAt: true } }),
  ])
  return {
    generatedAt: now.toISOString(),
    heartbeats: heartbeats.map((row) => ({
      connectorId: row.connectorId,
      version: row.version,
      status: row.status,
      startedAt: row.startedAt.toISOString(),
      sentAt: row.sentAt.toISOString(),
      receivedAt: row.receivedAt.toISOString(),
      lastSuccessAt: row.lastSuccessAt ? row.lastSuccessAt.toISOString() : null,
      queue: { pending: row.queuePending, uncertain: row.queueUncertain, failed: row.queueFailed, quarantined: row.queueQuarantined },
      sources: sourcesOf(row.sources),
    })),
    errors: errors.map((row) => ({
      id: row.id,
      connectorId: row.connectorId,
      stage: row.stage,
      code: row.code,
      message: row.message,
      sourceKey: row.sourceKey,
      attempts: row.attempts,
      occurredAt: row.occurredAt.toISOString(),
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    })),
    openErrors,
    quarantine: {
      total: quarantineTotal,
      items: quarantine.map((row) => ({
        id: row.id,
        fileName: row.fileName,
        state: row.state,
        reason: row.reason,
        scanStatus: row.scanStatus,
        createdAt: row.createdAt.toISOString(),
        messageId: row.message.id,
        subject: row.message.subject,
      })),
    },
    lastMessageAt: lastMessage ? lastMessage.receivedAt.toISOString() : null,
  }
}

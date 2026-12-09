/**
 * Relay очереди писем через LAN-шлюз (EMAIL_TRANSPORT=connector_relay; ТЗ 3.3.6, 2.5).
 *
 * Шлюз по исходящему HTTPS (подпись HMAC, lib/api/machine-auth.ts) забирает письма: запись переводится
 * в SENDING с арендой = номер попытки (attempts) и блокировкой RELAY_LOCK_MS. Результат принимается
 * только по актуальной аренде: устаревший отчёт (письмо уже переарендовано) — stale, без изменений.
 * Повторная выдача после истечения блокировки шлюз распознаёт по своему журналу и письмо не дублирует.
 * Лимиты в минуту/час, список разрешённых адресатов и срок жизни — как у direct_smtp (config.ts).
 */
import { z } from "zod"
import { silentLog, type NotificationLogger } from "../log"
import { isRecipientAllowed, isValidEmailAddress, readOutboxLimits, readRelaySender, type OutboxLimits } from "./config"
import { retryDelayMs, type ClaimedEmail, type OutboxStore } from "./outbox"

export const RELAY_LOCK_MS = 10 * 60_000
/** Верхняя граница номера аренды в контракте коннектора (`relayJobSchema.lease`). */
export const RELAY_MAX_LEASE = 1000

export const relayClaimRequestSchema = z.object({ schemaVersion: z.literal(1), limit: z.number().int().min(1).max(50) }).strict()

export const relayResultSchema = z
  .object({
    id: z.string().min(1).max(40),
    lease: z.number().int().min(1).max(1000),
    outcome: z.enum(["SENT", "TEMPFAIL", "PERMFAIL", "POLICY_REJECTED"]),
    route: z.string().max(64).nullable(),
    smtpCode: z.number().int().min(100).max(599).nullable(),
    detail: z.string().max(500).nullable(),
  })
  .strict()

export const relayResultRequestSchema = z.object({ schemaVersion: z.literal(1), results: z.array(relayResultSchema).max(200) }).strict()

export type RelayJob = {
  id: string
  lease: number
  from: string
  fromName: string | null
  replyTo: string | null
  to: string[]
  subject: string
  text: string
  html: string | null
  messageId: string
}

export type RelayDeps = {
  store: OutboxStore
  limits?: () => OutboxLimits
  sender?: () => ReturnType<typeof readRelaySender>
  clock?: () => Date
  random?: () => number
  logger?: NotificationLogger
}

export function createRelayService(deps: RelayDeps) {
  const clock = deps.clock ?? (() => new Date())
  const limitsOf = deps.limits ?? (() => readOutboxLimits())
  const senderOf = deps.sender ?? (() => readRelaySender())
  const log = deps.logger ?? silentLog

  async function claim(limit: number, connectorId: string | null): Promise<RelayJob[]> {
    const sender = senderOf()
    if (!sender) return []
    const now = clock()
    const limits = limitsOf()
    const lastMinute = await deps.store.countSentSince(new Date(now.getTime() - 60_000))
    const lastHour = await deps.store.countSentSince(new Date(now.getTime() - 3_600_000))
    const allowance = Math.max(0, Math.min(limit, limits.batchSize, limits.perMinute - lastMinute, limits.perHour - lastHour))
    if (allowance === 0) return []
    const claimed = await deps.store.claimDue(now, allowance, new Date(now.getTime() + RELAY_LOCK_MS))
    const jobs: RelayJob[] = []
    const domain = sender.fromAddress.split("@")[1] ?? "uketro.local"
    for (const email of claimed) {
      // Защита от бесконечного 10-минутного цикла повторной аренды (RELAY_LOCK_MS): если шлюз
      // не смог принять или отчитаться по письму за maxAttempts попыток (например, обрыв или сбой схемы),
      // запись завершается как FAILED, а не переарендуется бесконечно (и не упирается в lease > 1000).
      if (email.attempts > email.maxAttempts || email.attempts > RELAY_MAX_LEASE) {
        await deps.store.finish(email, { status: "FAILED", now, error: "RELAY_LEASE_EXHAUSTED", delivery: "FAILED" })
        log.warn("relay.lease_exhausted", { id: email.id, attempts: email.attempts, maxAttempts: email.maxAttempts, connectorId })
        continue
      }
      if (email.expiresAt && email.expiresAt.getTime() <= now.getTime()) {
        await deps.store.finish(email, { status: "EXPIRED", now, error: "EXPIRED", delivery: "FAILED" })
        continue
      }
      if (!isValidEmailAddress(email.to)) {
        await deps.store.finish(email, { status: "FAILED", now, error: "INVALID_RECIPIENT", delivery: "FAILED" })
        continue
      }
      if (!isRecipientAllowed(email.to, limits.allowedRecipients)) {
        await deps.store.finish(email, { status: "SKIPPED", now, error: "RECIPIENT_NOT_ALLOWED", delivery: "SKIPPED" })
        continue
      }
      jobs.push({
        id: email.id,
        lease: email.attempts,
        from: sender.fromAddress,
        fromName: sender.fromName ? sender.fromName.slice(0, 200) : null,
        replyTo: sender.replyTo,
        to: [email.to],
        subject: email.subject.replace(/[\r\n]+/g, " ").slice(0, 998),
        text: email.text,
        html: email.html,
        messageId: `<${email.id}@${domain}>`,
      })
    }
    if (jobs.length) log.info("relay.claimed", { count: jobs.length, connectorId })
    return jobs
  }

  async function applyResults(results: z.infer<typeof relayResultSchema>[], connectorId: string | null): Promise<{ accepted: number; stale: number }> {
    let accepted = 0
    let stale = 0
    for (const result of results) {
      const email: ClaimedEmail | null = (await deps.store.findLeased?.(result.id, result.lease)) ?? null
      if (!email || !deps.store.finishLeased) {
        stale += 1
        continue
      }
      const now = clock()
      const detail = [result.route, result.smtpCode, result.detail].filter((part) => part !== null && part !== "").join(" ").slice(0, 500) || null
      let ok: boolean
      if (result.outcome === "SENT") {
        ok = await deps.store.finishLeased(email, { status: "SENT", now, error: null, delivery: "SENT" })
      } else if (result.outcome === "TEMPFAIL" && email.attempts < email.maxAttempts) {
        const nextAttemptAt = new Date(now.getTime() + retryDelayMs(email.attempts, deps.random))
        ok = await deps.store.finishLeased(email, { status: "PENDING", now, error: `RELAY_TEMPFAIL: ${detail ?? ""}`.trim(), nextAttemptAt, delivery: "CREATED" })
      } else {
        ok = await deps.store.finishLeased(email, { status: "FAILED", now, error: `RELAY_${result.outcome}: ${detail ?? ""}`.trim(), delivery: "FAILED" })
      }
      if (ok) accepted += 1
      else stale += 1
    }
    if (accepted || stale) log.info("relay.results", { accepted, stale, connectorId })
    return { accepted, stale }
  }

  return { claim, applyResults }
}

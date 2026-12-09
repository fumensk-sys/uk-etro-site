import type { SmtpRouteConfig } from "./config.js"
import type { Logger } from "./log.js"
import { createNtlmHandshake } from "./ntlm.js"
import type { PlatformClient } from "./platform/client.js"
import type { RelayJob } from "./platform/schema.js"
import type { Queue, RelayLogEntry, RelayOutcome } from "./queue.js"
import { tlsOptions } from "./tls.js"

// Отправка писем платформы через LAN (ТЗ 3.3.6; EMAIL_TRANSPORT=connector_relay).
// Платформа вне LAN не хранит паролей AD/Exchange и не открывает входящих портов: коннектор сам забирает
// задания по исходящему HTTPS, сверяет их с локальной политикой и отправляет через Exchange 587
// (STARTTLS + AUTH NTLM), при недоступности — через PMG 26. Письма уходят с 81.1.247.226 (SPF).

export type RelayPolicy = {
  allowedSenders: string[]
  allowedRecipients: string[]
  maxRecipients: number
  maxMessageBytes: number
  ratePerMinute: number
}

export type SendResult = { ok: true; route: string } | { ok: false; outcome: Exclude<RelayOutcome, "SENT">; route: string | null; smtpCode: number | null; detail: string }

export interface SmtpSender {
  name: string
  send(job: RelayJob): Promise<void>
  close(): void
}

/** Ошибка SMTP: код ответа и этап (команда), без текста письма и паролей. */
export type SmtpFailure = { code: number | null; command: string | null; permanentForRecipient: boolean; message: string }

export function classifySmtpError(error: unknown): SmtpFailure {
  const e = error as { responseCode?: number; command?: string; code?: string; message?: string }
  const code = typeof e?.responseCode === "number" ? e.responseCode : null
  const command = typeof e?.command === "string" ? e.command.split(" ")[0]!.toUpperCase() : null
  // 5xx на RCPT/DATA — адрес или содержание отклонены: другой маршрут не поможет. 5xx на AUTH/MAIL — проблема маршрута.
  const permanentForRecipient = code !== null && code >= 500 && (command === "RCPT" || command === "DATA" || e?.code === "EENVELOPE" || e?.code === "EMESSAGE")
  const message = (e?.message ?? String(error)).replace(/[^\s<>@"',;:]+@[^\s<>@"',;:]+/g, "<адрес>").slice(0, 300)
  return { code, command, permanentForRecipient, message }
}

function addressAllowed(address: string, rules: string[]): boolean {
  if (rules.length === 0) return true
  const normalized = address.toLowerCase()
  const domain = normalized.split("@")[1] ?? ""
  return rules.some((rule) => {
    const r = rule.trim().toLowerCase()
    return r.includes("@") && !r.startsWith("@") ? r === normalized : r.replace(/^@/, "") === domain
  })
}

/** Проверка задания по локальной политике: платформа не может расширить отправителей и адресатов. */
export function checkJob(job: RelayJob, policy: RelayPolicy): string | null {
  if (!policy.allowedSenders.map((value) => value.toLowerCase()).includes(job.from.toLowerCase())) return "SENDER_NOT_ALLOWED"
  if (job.to.length > policy.maxRecipients) return "TOO_MANY_RECIPIENTS"
  if (job.to.some((address) => !addressAllowed(address, policy.allowedRecipients))) return "RECIPIENT_NOT_ALLOWED"
  const size = Buffer.byteLength(job.subject) + Buffer.byteLength(job.text) + Buffer.byteLength(job.html ?? "")
  if (size > policy.maxMessageBytes) return "MESSAGE_TOO_LARGE"
  return null
}

export class RateLimiter {
  private readonly sent: number[] = []
  constructor(private readonly perMinute: number, private readonly now: () => number = Date.now) {}
  take(): boolean {
    const now = this.now()
    while (this.sent.length && this.sent[0]! <= now - 60_000) this.sent.shift()
    if (this.sent.length >= this.perMinute) return false
    this.sent.push(now)
    return true
  }
}

/** Отправитель через nodemailer: TLS по tls.ts, AUTH NTLM — собственный механизм (ntlm.ts). */
export async function createNodemailerSender(route: SmtpRouteConfig, password: string | null): Promise<SmtpSender> {
  const nodemailer = await import("nodemailer")
  const auth =
    route.auth.mode === "ntlm"
      ? { type: "custom" as const, method: "NTLM", user: route.auth.username, pass: password ?? "" }
      : undefined
  const domain = route.auth.mode === "ntlm" ? route.auth.domain : ""
  const transporter = nodemailer.createTransport({
    host: route.host,
    port: route.port,
    secure: false,
    requireTLS: route.starttls === "required",
    ignoreTLS: route.starttls === "none",
    tls: route.starttls === "required" ? tlsOptions({ caFile: route.caFile, pinSha256: route.tlsPinSha256, servername: route.servername }, route.host) : undefined,
    connectionTimeout: route.timeoutMs,
    greetingTimeout: route.timeoutMs,
    socketTimeout: route.timeoutMs,
    name: "uketro-connector",
    auth,
    customAuth: {
      NTLM: async (ctx: { auth: { credentials: { user: string; pass: string } }; sendCommand: (command: string) => Promise<{ status: number; text?: string; response?: string }> }) => {
        const handshake = createNtlmHandshake({ username: ctx.auth.credentials.user, domain, password: ctx.auth.credentials.pass })
        const challenge = await ctx.sendCommand(`AUTH NTLM ${handshake.negotiate()}`)
        if (challenge.status !== 334) throw Object.assign(new Error("SMTP не принял AUTH NTLM"), { responseCode: challenge.status, command: "AUTH" })
        const token = String(challenge.text ?? challenge.response ?? "").replace(/^334\s*/, "").trim()
        const done = await ctx.sendCommand(handshake.authenticate(token))
        if (done.status !== 235) throw Object.assign(new Error("SMTP отклонил учётную запись (NTLM)"), { responseCode: done.status, command: "AUTH" })
      },
    },
  } as Parameters<typeof nodemailer.createTransport>[0])
  return {
    name: route.name,
    async send(job) {
      await transporter.sendMail({
        from: job.fromName ? { name: job.fromName, address: job.from } : job.from,
        envelope: { from: job.from, to: job.to },
        to: job.to,
        replyTo: job.replyTo ?? undefined,
        subject: job.subject,
        text: job.text,
        html: job.html ?? undefined,
        messageId: job.messageId,
        headers: { "Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "All" },
        disableFileAccess: true,
        disableUrlAccess: true,
      })
    },
    close: () => transporter.close(),
  }
}

/** Отправка по маршрутам в порядке приоритета. */
export async function sendViaRoutes(job: RelayJob, senders: SmtpSender[]): Promise<SendResult> {
  let last: SendResult | null = null
  for (const sender of senders) {
    try {
      await sender.send(job)
      return { ok: true, route: sender.name }
    } catch (error) {
      const failure = classifySmtpError(error)
      if (failure.permanentForRecipient) return { ok: false, outcome: "PERMFAIL", route: sender.name, smtpCode: failure.code, detail: failure.message }
      last = { ok: false, outcome: "TEMPFAIL", route: sender.name, smtpCode: failure.code, detail: failure.message }
    }
  }
  return last ?? { ok: false, outcome: "TEMPFAIL", route: null, smtpCode: null, detail: "Нет маршрутов SMTP" }
}

export type RelayDeps = {
  platform: Pick<PlatformClient, "claimEmails" | "reportEmails">
  queue: Queue
  senders: SmtpSender[]
  policy: RelayPolicy
  limiter: RateLimiter
  batchSize: number
  log: Logger
}

export type RelayReport = { claimed: number; sent: number; failed: number; deferred: number; reported: number; blocked: boolean }

/** Один проход: отчёт по прошлым исходам → забор заданий → отправка → отчёт. */
export async function relayOnce(deps: RelayDeps): Promise<RelayReport> {
  const report: RelayReport = { claimed: 0, sent: 0, failed: 0, deferred: 0, reported: 0, blocked: false }
  report.reported += await flushResults(deps)

  const claimed = await deps.platform.claimEmails(deps.batchSize)
  if (claimed.kind === "unauthorized") {
    report.blocked = true
    deps.log("error", "relay.unauthorized")
    return report
  }
  if (claimed.kind !== "ok") {
    deps.log("warn", "relay.claim_failed", {
      kind: claimed.kind,
      ...(claimed.kind === "uncertain" ? { reason: claimed.reason } : {}),
      ...(claimed.kind === "retry" ? { code: claimed.code, retryAfterMs: claimed.retryAfterMs } : {}),
      ...(claimed.kind === "rejected" ? { status: claimed.status, code: claimed.code } : {}),
    })
    return report
  }
  report.claimed = claimed.value.jobs.length

  for (const job of claimed.value.jobs) {
    const previous = deps.queue.relayFinal(job.id)
    if (previous) {
      // Письмо уже отправлено (или окончательно отклонено) — повторяем только отчёт.
      deps.queue.relayRelease(job.id, job.lease)
      continue
    }
    const violation = checkJob(job, deps.policy)
    if (violation) {
      deps.queue.recordRelay({ outboxId: job.id, lease: job.lease, outcome: "POLICY_REJECTED", route: null, smtpCode: null, detail: violation })
      report.failed += 1
      deps.log("warn", "relay.policy_rejected", { id: job.id, reason: violation })
      continue
    }
    if (!deps.limiter.take()) {
      deps.queue.recordRelay({ outboxId: job.id, lease: job.lease, outcome: "TEMPFAIL", route: null, smtpCode: null, detail: "LOCAL_RATE_LIMIT" })
      report.deferred += 1
      continue
    }
    const result = await sendViaRoutes(job, deps.senders)
    const entry: RelayLogEntry = result.ok
      ? { outboxId: job.id, lease: job.lease, outcome: "SENT", route: result.route, smtpCode: 250, detail: null }
      : { outboxId: job.id, lease: job.lease, outcome: result.outcome, route: result.route, smtpCode: result.smtpCode, detail: result.detail }
    deps.queue.recordRelay(entry)
    if (result.ok) report.sent += 1
    else if (result.outcome === "PERMFAIL") report.failed += 1
    else report.deferred += 1
    deps.log(result.ok ? "info" : "warn", "relay.result", { id: job.id, outcome: entry.outcome, route: entry.route, code: entry.smtpCode })
  }

  report.reported += await flushResults(deps)
  return report
}

async function flushResults(deps: RelayDeps): Promise<number> {
  const pending = deps.queue.unreportedRelay(100)
  if (pending.length === 0) return 0
  const sent = await deps.platform.reportEmails(
    pending.map((entry) => ({ id: entry.outboxId, lease: entry.lease, outcome: entry.outcome, route: entry.route, smtpCode: entry.smtpCode, detail: entry.detail })),
  )
  if (sent.kind !== "ok") return 0
  deps.queue.markRelayReported(pending.map((entry) => entry.outboxId))
  return pending.length
}

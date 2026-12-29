/**
 * Исполнитель планировщика.
 *
 * Каждый такт (по умолчанию 15 с):
 *   1. Аренда ведущего экземпляра в БД (`SchedulerLease`). В production
 *      работают два слота (blue и green): задачи выполняет один процесс.
 *      Более поздний по времени старта процесс забирает аренду — после
 *      выкладки задачи выполняет новый релиз, а не тёплый слот отката.
 *   2. Для каждой задачи — последний слот расписания. Запуск фиксируется
 *      вставкой (key, scheduledFor) с уникальным ключом: второй экземпляр или
 *      повторный такт ту же пару не запустит (ТЗ 3.3.3).
 *   3. Задача выполняется с тайм-аутом, итог и код ошибки — в `ScheduledJobRun`.
 *      Слот с ошибкой повторяется через `retryDelayMs`, пока не исчерпаны
 *      попытки задачи. Зависший запуск (процесс упал) через два тайм-аута
 *      считается неудачной попыткой.
 */
import { randomUUID } from "node:crypto"
import { errorCode, silentLog, type NotificationLogger } from "@/lib/notifications/log"
import type { JobResult, RegisteredJob } from "./registry"

export type LeaseRequest = {
  name: string
  holderId: string
  holderStartedAt: Date
  now: Date
  ttlMs: number
}

export type ClaimRunInput = {
  jobKey: string
  scheduledFor: Date
  instanceId: string
  now: Date
  /** RUNNING, начатый раньше, — зависший запуск. */
  staleBefore: Date
  /** FAILED, завершённый раньше, можно повторить. */
  retryBefore: Date
  maxAttempts: number
}

export interface SchedulerStore {
  tryAcquireLease(request: LeaseRequest): Promise<boolean>
  releaseLease(name: string, holderId: string): Promise<void>
  /** id запуска или null, если слот занят, выполнен или попытки исчерпаны. */
  claimRun(input: ClaimRunInput): Promise<string | null>
  finishRun(input: {
    id: string
    status: "SUCCEEDED" | "FAILED"
    finishedAt: Date
    error: string | null
    result: Record<string, unknown> | null
  }): Promise<void>
}

export type TickReport = {
  leader: boolean
  started: string[]
  finished: Array<{ key: string; status: "SUCCEEDED" | "FAILED" }>
}

export type SchedulerDeps = {
  store: SchedulerStore
  jobs: () => RegisteredJob[]
  clock?: () => Date
  logger?: NotificationLogger
  instanceId?: string
  /** Время старта процесса — для передачи аренды новому релизу. */
  startedAt?: Date
  tickMs?: number
  leaseTtlMs?: number
  /** false — без аренды (разовый запуск из CLI или теста). */
  useLease?: boolean
  /** Максимум одновременно выполняющихся задач в одном процессе (защита пула БД). */
  maxConcurrentJobs?: number
}

export const LEASE_NAME = "scheduler"
export const MAX_CONCURRENT_JOBS = 2

export class JobTimeoutError extends Error {
  readonly code = "JOB_TIMEOUT"

  constructor(
    readonly key: string,
    readonly timeoutMs: number,
  ) {
    super("JOB_TIMEOUT")
    this.name = "JobTimeoutError"
  }
}

function toResult(result: JobResult): Record<string, unknown> | null {
  if (!result || typeof result !== "object") return null
  return result
}

export function createScheduler(deps: SchedulerDeps) {
  const clock = deps.clock ?? (() => new Date())
  const log = deps.logger ?? silentLog
  const instanceId = deps.instanceId ?? `${process.env.RELEASE_ID ?? "dev"}:${process.pid}:${randomUUID().slice(0, 8)}`
  const startedAt = deps.startedAt ?? clock()
  const tickMs = deps.tickMs ?? 15_000
  const leaseTtlMs = deps.leaseTtlMs ?? Math.max(tickMs * 6, 60_000)
  const useLease = deps.useLease ?? true
  const maxConcurrentJobs = Math.max(1, deps.maxConcurrentJobs ?? MAX_CONCURRENT_JOBS)
  const running = new Map<string, Promise<void>>()
  const inFlightOutcomes = new Set<Promise<void>>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = true
  let leader = false
  let failedTicks = 0

  function startExecution(
    job: RegisteredJob,
    runId: string,
    scheduledFor: Date,
  ): { outcome: Promise<"SUCCEEDED" | "FAILED">; rawSettled: Promise<void> } {
    const controller = new AbortController()
    const now = clock()
    let timeout: ReturnType<typeof setTimeout> | null = null

    const rawRunPromise = Promise.resolve().then(() =>
      job.run({ key: job.key, scheduledFor, now, runId, signal: controller.signal, log }),
    )

    // Снимаем признак выполнения строго после завершения исходного промиса job.run(...),
    // а не после Promise.race, чтобы зависший на тайм-ауте запрос БД не перекрылся ретраем.
    const rawSettled = rawRunPromise
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        running.delete(job.key)
      })

    running.set(job.key, rawSettled)

    const outcome = (async (): Promise<"SUCCEEDED" | "FAILED"> => {
      try {
        const result = await Promise.race([
          rawRunPromise,
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => {
              // Сначала reject: задача, остановившаяся по сигналу, не должна выиграть гонку как SUCCEEDED.
              reject(new JobTimeoutError(job.key, job.timeoutMs))
              controller.abort()
            }, job.timeoutMs)
            timeout.unref?.()
          }),
        ])
        await deps.store.finishRun({ id: runId, status: "SUCCEEDED", finishedAt: clock(), error: null, result: toResult(result) })
        return "SUCCEEDED"
      } catch (error) {
        const code = errorCode(error)
        log.error("scheduler.jobFailed", { job: job.key, code })
        await deps.store
          .finishRun({ id: runId, status: "FAILED", finishedAt: clock(), error: code, result: null })
          .catch(() => log.error("scheduler.finishFailed", { job: job.key }))
        return "FAILED"
      } finally {
        if (timeout) clearTimeout(timeout)
      }
    })()

    return { outcome, rawSettled }
  }

  /**
   * Один такт. `wait: true` — дождаться завершения запущенных задач
   * (CLI, тесты); в фоновом цикле задачи идут параллельно тактам.
   */
  async function tick(options: { wait?: boolean } = {}): Promise<TickReport> {
    const now = clock()
    const report: TickReport = { leader: true, started: [], finished: [] }
    if (useLease) {
      report.leader = await deps.store.tryAcquireLease({
        name: LEASE_NAME,
        holderId: instanceId,
        holderStartedAt: startedAt,
        now,
        ttlMs: leaseTtlMs,
      })
      if (report.leader !== leader) {
        leader = report.leader
        log.info(leader ? "scheduler.leaderAcquired" : "scheduler.leaderLost", { instanceId })
      }
      if (!report.leader) return report
    }
    const launched: Array<Promise<void>> = []
    for (const job of deps.jobs()) {
      if (running.size >= maxConcurrentJobs) break
      if (running.has(job.key)) continue
      const scheduledFor = job.latestSlot(now)
      if (!scheduledFor) continue
      const runId = await deps.store.claimRun({
        jobKey: job.key,
        scheduledFor,
        instanceId,
        now,
        staleBefore: new Date(now.getTime() - job.timeoutMs * 2),
        retryBefore: new Date(now.getTime() - job.retryDelayMs),
        maxAttempts: job.attempts,
      })
      if (!runId) continue
      report.started.push(job.key)
      const { outcome } = startExecution(job, runId, scheduledFor)
      const tracked = outcome.then((status) => {
        report.finished.push({ key: job.key, status })
      })
      inFlightOutcomes.add(tracked)
      void tracked.finally(() => {
        inFlightOutcomes.delete(tracked)
      })
      launched.push(tracked)
    }
    if (options.wait) await Promise.all(launched)
    return report
  }

  async function safeTick() {
    try {
      await tick()
      if (failedTicks > 0) log.info("scheduler.recovered", { failedTicks })
      failedTicks = 0
    } catch (error) {
      failedTicks += 1
      // БД недоступна — не засоряем журнал: первая ошибка и затем раз в 40 тактов.
      if (failedTicks === 1 || failedTicks % 40 === 0) {
        log.error("scheduler.tickFailed", { code: errorCode(error), failedTicks })
      }
    }
  }

  let current: Promise<void> | null = null

  /** Такты идут цепочкой: следующий ставится после завершения предыдущего. */
  function loop() {
    if (stopped) return
    current = safeTick().finally(() => {
      current = null
      if (stopped) return
      timer = setTimeout(loop, tickMs)
      timer.unref?.()
    })
  }

  return {
    instanceId,
    tick,
    start() {
      if (!stopped) return
      stopped = false
      log.info("scheduler.started", { instanceId, tickMs })
      loop()
    },
    async stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      if (current) await current
      await Promise.allSettled([...running.values(), ...inFlightOutcomes])
      if (useLease) await deps.store.releaseLease(LEASE_NAME, instanceId).catch(() => {})
    },
  }
}

export type Scheduler = ReturnType<typeof createScheduler>

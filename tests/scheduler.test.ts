import assert from "node:assert/strict"
import test from "node:test"
import { latestCronOccurrence, parseCron } from "../lib/scheduler/cron"
import { createJobRegistry, parseInterval, type JobDefinition } from "../lib/scheduler/registry"
import { createScheduler, MAX_CONCURRENT_JOBS, type SchedulerStore } from "../lib/scheduler/run"

type Run = {
  id: string
  jobKey: string
  scheduledFor: number
  status: "RUNNING" | "SUCCEEDED" | "FAILED"
  attempt: number
  instanceId: string
  startedAt: Date
  finishedAt: Date | null
  error: string | null
}

type Lease = { holderId: string; holderStartedAt: Date; expiresAt: Date }

/** Модель `ScheduledJobRun` и `SchedulerLease` с той же семантикой, что `lib/scheduler/prisma-store.ts`. */
function memoryScheduler() {
  const runs: Run[] = []
  let lease: Lease | null = null
  let seq = 0
  const store: SchedulerStore = {
    async tryAcquireLease({ holderId, holderStartedAt, now, ttlMs }) {
      const expiresAt = new Date(now.getTime() + ttlMs)
      if (!lease || lease.holderId === holderId) {
        lease = { holderId, holderStartedAt: lease?.holderStartedAt ?? holderStartedAt, expiresAt }
        return true
      }
      const expired = lease.expiresAt <= now
      const newer = holderStartedAt > lease.holderStartedAt
      if (!expired && !newer) return false
      lease = { holderId, holderStartedAt, expiresAt }
      return true
    },
    async releaseLease(_name, holderId) {
      if (lease?.holderId === holderId) lease = null
    },
    async claimRun({ jobKey, scheduledFor, instanceId, now, staleBefore, retryBefore, maxAttempts }) {
      const existing = runs.find((run) => run.jobKey === jobKey && run.scheduledFor === scheduledFor.getTime())
      if (!existing) {
        const run: Run = {
          id: `run${++seq}`,
          jobKey,
          scheduledFor: scheduledFor.getTime(),
          status: "RUNNING",
          attempt: 1,
          instanceId,
          startedAt: now,
          finishedAt: null,
          error: null,
        }
        runs.push(run)
        return run.id
      }
      const retryable =
        existing.attempt < maxAttempts &&
        ((existing.status === "FAILED" && existing.finishedAt! < retryBefore) ||
          (existing.status === "RUNNING" && existing.startedAt < staleBefore))
      if (!retryable) return null
      Object.assign(existing, { status: "RUNNING", instanceId, startedAt: now, finishedAt: null, attempt: existing.attempt + 1 })
      return existing.id
    },
    async finishRun({ id, status, finishedAt, error }) {
      Object.assign(runs.find((run) => run.id === id)!, { status, finishedAt, error })
    },
  }
  return { store, runs, lease: () => lease }
}

function job(overrides: Partial<JobDefinition> & Pick<JobDefinition, "run">): JobDefinition {
  return { key: "test.job", description: "Тестовая задача", schedule: { every: "5m" }, ...overrides }
}

const T0 = new Date("2026-10-06T08:00:30.000Z")

test("a slot runs once even when ticked again or by a second slot (blue/green)", async () => {
  const memory = memoryScheduler()
  const registry = createJobRegistry()
  let calls = 0
  registry.register(job({ run: async () => void (calls += 1) }))
  const clock = () => T0
  const blue = createScheduler({ store: memory.store, jobs: registry.list, clock, instanceId: "blue", useLease: false })
  const green = createScheduler({ store: memory.store, jobs: registry.list, clock, instanceId: "green", useLease: false })
  await blue.tick({ wait: true })
  await blue.tick({ wait: true })
  await green.tick({ wait: true })
  assert.equal(calls, 1)
  assert.equal(memory.runs.length, 1)
  assert.equal(memory.runs[0].status, "SUCCEEDED")
  assert.equal(memory.runs[0].scheduledFor, new Date("2026-10-06T08:00:00.000Z").getTime())
})

test("only the lease holder runs jobs; a newer release takes the lease over", async () => {
  const memory = memoryScheduler()
  const registry = createJobRegistry()
  const ran: string[] = []
  registry.register(job({ run: async ({ runId }) => void ran.push(runId) }))
  let now = T0
  const clock = () => now
  const old = createScheduler({ store: memory.store, jobs: registry.list, clock, instanceId: "old", startedAt: new Date(T0.getTime() - 3_600_000) })
  const fresh = createScheduler({ store: memory.store, jobs: registry.list, clock, instanceId: "new", startedAt: T0 })
  assert.equal((await old.tick({ wait: true })).leader, true)
  assert.equal((await fresh.tick({ wait: true })).leader, true)
  // Аренда нового релиза ещё действует (TTL 90 с): старый слот задачи не берёт.
  now = new Date(T0.getTime() + 30_000)
  assert.equal((await old.tick({ wait: true })).leader, false)
  assert.equal(memory.lease()?.holderId, "new")
})

test("a failed slot is retried after the delay until attempts run out", async () => {
  const memory = memoryScheduler()
  const registry = createJobRegistry()
  let calls = 0
  registry.register(
    job({
      schedule: { cron: "0 9 * * *" },
      attempts: 2,
      retryDelayMs: 60_000,
      run: async () => {
        calls += 1
        throw Object.assign(new Error("boom"), { code: "DB_DOWN" })
      },
    }),
  )
  let now = new Date("2026-10-06T02:00:10.000Z") // 09:00:10 по Новосибирску
  const scheduler = createScheduler({ store: memory.store, jobs: registry.list, clock: () => now, useLease: false })
  await scheduler.tick({ wait: true })
  assert.deepEqual([memory.runs[0].status, memory.runs[0].error, memory.runs[0].attempt], ["FAILED", "DB_DOWN", 1])

  // До паузы повтора слот не запускается снова.
  await scheduler.tick({ wait: true })
  assert.equal(calls, 1)

  now = new Date(now.getTime() + 61_000)
  await scheduler.tick({ wait: true })
  assert.deepEqual([calls, memory.runs[0].attempt], [2, 2])

  now = new Date(now.getTime() + 61_000)
  await scheduler.tick({ wait: true })
  assert.equal(calls, 2, "попытки исчерпаны")
  assert.equal(memory.runs.length, 1)
})

test("job timeout aborts the job and records JOB_TIMEOUT", async () => {
  const memory = memoryScheduler()
  const registry = createJobRegistry()
  let aborted = false
  registry.register(
    job({
      timeoutMs: 20,
      run: ({ signal }) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => {
            aborted = true
            resolve()
          })
        }),
    }),
  )
  const scheduler = createScheduler({ store: memory.store, jobs: registry.list, clock: () => T0, useLease: false })
  // Таймер тайм-аута снят с учёта (unref) — держим цикл событий, пока ждём.
  const keepAlive = setInterval(() => {}, 1_000)
  const report = await scheduler.tick({ wait: true }).finally(() => clearInterval(keepAlive))
  assert.deepEqual(report.finished, [{ key: "test.job", status: "FAILED" }])
  assert.equal(memory.runs[0].error, "JOB_TIMEOUT")
  assert.equal(aborted, true)
})

test("cron slots are computed in Novosibirsk time (UTC+7)", () => {
  const fields = parseCron("0 9 * * *")
  const slot = latestCronOccurrence(fields, new Date("2026-10-06T03:30:00.000Z"), "Asia/Novosibirsk")
  assert.equal(slot?.toISOString(), "2026-10-06T02:00:00.000Z")
  const before = latestCronOccurrence(fields, new Date("2026-10-06T01:59:00.000Z"), "Asia/Novosibirsk")
  assert.equal(before?.toISOString(), "2026-10-05T02:00:00.000Z")
})

test("registry validates keys, intervals and attempts", () => {
  const registry = createJobRegistry()
  assert.throws(() => registry.register(job({ key: "NoModule", run: async () => {} })))
  assert.throws(() => registry.register(job({ schedule: { every: "1s" }, run: async () => {} })))
  assert.throws(() => registry.register(job({ attempts: 0, run: async () => {} })))
  assert.throws(() => parseCron("61 * * * *"))
  assert.equal(parseInterval("5m"), 300_000)
  const cronJob = registry.register(job({ key: "test.cron", schedule: { cron: "*/15 * * * *" }, run: async () => {} }))
  assert.equal(cronJob.attempts, 3)
  assert.equal(registry.register(job({ run: async () => {} })).attempts, 1)
})

test("MAX_CONCURRENT_JOBS = 2 ограничивает параллелизм tick(), а running очищается только в finally исходного job.run()", async () => {
  assert.equal(MAX_CONCURRENT_JOBS, 2)

  // 1. Проверка лимита MAX_CONCURRENT_JOBS = 2
  const memory = memoryScheduler()
  const registry = createJobRegistry()
  let active = 0
  let peakActive = 0
  const releases: Array<() => void> = []

  for (const idx of [1, 2, 3, 4]) {
    registry.register(
      job({
        key: `test.concurrent${idx}`,
        run: () =>
          new Promise<void>((resolve) => {
            active += 1
            peakActive = Math.max(peakActive, active)
            releases.push(() => {
              active -= 1
              resolve()
            })
          }),
      }),
    )
  }

  const scheduler = createScheduler({ store: memory.store, jobs: registry.list, clock: () => T0, useLease: false })
  const tick1 = await scheduler.tick()
  assert.equal(tick1.started.length, 2, "первый такт запускает не более MAX_CONCURRENT_JOBS = 2 задач")
  assert.equal(peakActive, 2)

  // Повторный такт при занятых слотах не запускает 3-ю и 4-ю задачи
  const tickWhileBusy = await scheduler.tick()
  assert.equal(tickWhileBusy.started.length, 0)

  // Освобождаем первые две задачи и дожидаемся микрозадач finally
  while (releases.length > 0) releases.shift()!()
  await new Promise((resolve) => setTimeout(resolve, 10))

  const tick2 = await scheduler.tick()
  assert.equal(tick2.started.length, 2, "следующий такт запускает оставшиеся 2 задачи")
  assert.equal(peakActive, 2)
  while (releases.length > 0) releases.shift()!()
  await scheduler.stop()

  // 2. Зависший после JobTimeoutError промис job.run удерживает ключ в running до своего завершения
  const timeoutMem = memoryScheduler()
  const timeoutReg = createJobRegistry()
  let runCalls = 0
  let releaseHungDbQuery!: () => void

  timeoutReg.register(
    job({
      key: "test.hungdb",
      timeoutMs: 20,
      attempts: 2,
      retryDelayMs: 10,
      run: () => {
        runCalls += 1
        if (runCalls === 1) {
          // Имитируем неотменяемый запрос БД, игнорирующий AbortSignal
          return new Promise<void>((resolve) => {
            releaseHungDbQuery = resolve
          })
        }
        return Promise.resolve()
      },
    }),
  )

  let now = T0
  const timeoutSched = createScheduler({ store: timeoutMem.store, jobs: timeoutReg.list, clock: () => now, useLease: false })
  const keepAlive = setInterval(() => {}, 1_000)
  try {
    const firstReport = await timeoutSched.tick({ wait: true })
    assert.deepEqual(firstReport.finished, [{ key: "test.hungdb", status: "FAILED" }])
    assert.equal(timeoutMem.runs[0]?.error, "JOB_TIMEOUT")
    assert.equal(runCalls, 1)

    // Время прошло больше retryDelayMs, но исходный промис ещё висит -> ретрай НЕ должен наложиться
    now = new Date(now.getTime() + 30_000)
    const overlapReport = await timeoutSched.tick({ wait: true })
    assert.equal(overlapReport.started.length, 0, "зависший промис не должен перекрываться новым запуском")
    assert.equal(runCalls, 1)

    // Как только исходный промис завершился, finally освобождает running и следующий такт выполняет ретрай
    releaseHungDbQuery()
    await new Promise((resolve) => setTimeout(resolve, 10))
    const retryReport = await timeoutSched.tick({ wait: true })
    assert.deepEqual(retryReport.started, ["test.hungdb"])
    assert.deepEqual(retryReport.finished, [{ key: "test.hungdb", status: "SUCCEEDED" }])
    assert.equal(runCalls, 2)
  } finally {
    clearInterval(keepAlive)
    await timeoutSched.stop()
  }
})

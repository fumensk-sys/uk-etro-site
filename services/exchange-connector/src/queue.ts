import { mkdirSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"

// Локальная очередь на VM (п. 3.6.7). Новые элементы и контрольная точка источника пишутся
// одной транзакцией: обрыв или перезапуск не теряют элементы и не сдвигают точку вперёд очереди.
//
// Состояния элемента:
//   NEW        — известен id из ящика, письмо ещё не загружено
//   FETCHED    — исходный MIME сохранён в очереди
//   UNCERTAIN  — письмо отправлено, результат неизвестен (обрыв); перед повтором — сверка lookup
//   RECEIVING  — платформа приняла письмо и ждёт содержимое вложений
//   ACKED      — платформа подтвердила полный приём, MIME из очереди удалён
//   FAILED     — ошибка без автоматического повтора, ждёт разбора (команда retry)

export type ItemState = "NEW" | "FETCHED" | "UNCERTAIN" | "RECEIVING" | "ACKED" | "FAILED"

export type QueueItem = {
  sourceKey: string
  itemKey: string
  changeKey: string | null
  state: ItemState
  attempts: number
  nextAttemptAt: number
  lastError: string | null
  platformId: string | null
  folder: string | null
  receivedAt: string | null
}

export type QueueCounts = { pending: number; uncertain: number; failed: number; quarantined: number; acked: number }

export type ErrorEntry = {
  key: string
  stage: "FETCH" | "PARSE" | "SCAN" | "SEND" | "FILE" | "CONFIG"
  code: string
  message: string
  sourceKey: string | null
  itemKey: string | null
  attempts: number
  occurredAt: string
  resolvedAt: string | null
}

type Row = Record<string, string | number | null | Uint8Array>

const SCHEMA = `
CREATE TABLE IF NOT EXISTS items (
  source_key TEXT NOT NULL,
  item_key TEXT NOT NULL,
  change_key TEXT,
  state TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  platform_id TEXT,
  folder TEXT,
  received_at TEXT,
  mime BLOB,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (source_key, item_key)
);
CREATE INDEX IF NOT EXISTS items_due ON items (state, next_attempt_at);
CREATE TABLE IF NOT EXISTS checkpoints (
  source_key TEXT PRIMARY KEY,
  sync_state TEXT,
  updated_at INTEGER NOT NULL,
  last_sync_at INTEGER,
  last_success_at INTEGER,
  last_error_code TEXT
);
CREATE TABLE IF NOT EXISTS errors (
  key TEXT PRIMARY KEY,
  stage TEXT NOT NULL,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  source_key TEXT,
  item_key TEXT,
  attempts INTEGER NOT NULL,
  occurred_at TEXT NOT NULL,
  resolved_at TEXT,
  reported INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS quarantine (
  sha256 TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  source_key TEXT NOT NULL,
  item_key TEXT NOT NULL,
  signature TEXT,
  created_at INTEGER NOT NULL
);
-- Relay писем платформы: исход по id записи EmailOutbox. Повторная выдача того же письма после
-- обрыва (новая аренда) не отправляет его снова, а повторяет отчёт.
CREATE TABLE IF NOT EXISTS relay_log (
  outbox_id TEXT PRIMARY KEY,
  lease INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  route TEXT,
  smtp_code INTEGER,
  detail TEXT,
  reported INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
`

export type RelayOutcome = "SENT" | "TEMPFAIL" | "PERMFAIL" | "POLICY_REJECTED"
export type RelayLogEntry = { outboxId: string; lease: number; outcome: RelayOutcome; route: string | null; smtpCode: number | null; detail: string | null }

function relayEntry(row: Row): RelayLogEntry {
  return {
    outboxId: String(row.outbox_id),
    lease: Number(row.lease),
    outcome: row.outcome as RelayOutcome,
    route: (row.route as string | null) ?? null,
    smtpCode: row.smtp_code === null || row.smtp_code === undefined ? null : Number(row.smtp_code),
    detail: (row.detail as string | null) ?? null,
  }
}

function toItem(row: Row): QueueItem {
  return {
    sourceKey: String(row.source_key),
    itemKey: String(row.item_key),
    changeKey: (row.change_key as string | null) ?? null,
    state: row.state as ItemState,
    attempts: Number(row.attempts),
    nextAttemptAt: Number(row.next_attempt_at),
    lastError: (row.last_error as string | null) ?? null,
    platformId: (row.platform_id as string | null) ?? null,
    folder: (row.folder as string | null) ?? null,
    receivedAt: (row.received_at as string | null) ?? null,
  }
}

export class Queue {
  private readonly db: DatabaseSync

  constructor(file: string, private readonly now: () => number = () => Date.now()) {
    if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true, mode: 0o750 })
    this.db = new DatabaseSync(file)
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;")
    this.db.exec(SCHEMA)
  }

  // ===== relay писем =====

  relayFinal(outboxId: string): RelayLogEntry | null {
    const row = this.db.prepare("SELECT * FROM relay_log WHERE outbox_id = ? AND outcome IN ('SENT','PERMFAIL','POLICY_REJECTED')").get(outboxId) as Row | undefined
    return row ? relayEntry(row) : null
  }

  recordRelay(entry: RelayLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO relay_log (outbox_id, lease, outcome, route, smtp_code, detail, reported, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(outbox_id) DO UPDATE SET lease = excluded.lease, outcome = excluded.outcome, route = excluded.route,
           smtp_code = excluded.smtp_code, detail = excluded.detail, reported = 0`,
      )
      .run(entry.outboxId, entry.lease, entry.outcome, entry.route, entry.smtpCode, entry.detail, this.now())
  }

  /** Переаренда того же письма: отчёт об окончательном исходе уйдёт с новым номером аренды. */
  relayRelease(outboxId: string, lease: number): void {
    this.db.prepare("UPDATE relay_log SET lease = ?, reported = 0 WHERE outbox_id = ?").run(lease, outboxId)
  }

  unreportedRelay(limit = 100): RelayLogEntry[] {
    return (this.db.prepare("SELECT * FROM relay_log WHERE reported = 0 ORDER BY created_at LIMIT ?").all(limit) as Row[]).map(relayEntry)
  }

  markRelayReported(ids: string[]): void {
    const statement = this.db.prepare("UPDATE relay_log SET reported = 1 WHERE outbox_id = ?")
    for (const id of ids) statement.run(id)
  }

  /** Журнал хранится 30 дней — дольше любой аренды и повторов платформы. */
  pruneRelay(olderThanMs = 30 * 86_400_000): void {
    this.db.prepare("DELETE FROM relay_log WHERE reported = 1 AND created_at < ?").run(this.now() - olderThanMs)
  }

  relayCounts(): { unreported: number; sentLastHour: number } {
    const unreported = Number((this.db.prepare("SELECT COUNT(*) AS n FROM relay_log WHERE reported = 0").get() as Row).n)
    const sentLastHour = Number((this.db.prepare("SELECT COUNT(*) AS n FROM relay_log WHERE outcome = 'SENT' AND created_at >= ?").get(this.now() - 3_600_000) as Row).n)
    return { unreported, sentLastHour }
  }

  close(): void {
    this.db.close()
  }

  private transaction<T>(run: () => T): T {
    this.db.exec("BEGIN IMMEDIATE")
    try {
      const result = run()
      this.db.exec("COMMIT")
      return result
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    }
  }

  getSyncState(sourceKey: string): string | null {
    const row = this.db.prepare("SELECT sync_state FROM checkpoints WHERE source_key = ?").get(sourceKey) as Row | undefined
    return (row?.sync_state as string | null | undefined) ?? null
  }

  // Новые элементы и новая контрольная точка — атомарно.
  enqueue(sourceKey: string, items: Array<{ itemKey: string; changeKey: string | null; folder: string | null }>, syncState: string | null): number {
    const at = this.now()
    return this.transaction(() => {
      const insert = this.db.prepare(
        "INSERT OR IGNORE INTO items (source_key, item_key, change_key, state, folder, created_at, updated_at) VALUES (?, ?, ?, 'NEW', ?, ?, ?)",
      )
      let added = 0
      for (const item of items) added += Number(insert.run(sourceKey, item.itemKey, item.changeKey, item.folder, at, at).changes)
      this.db.prepare(
        `INSERT INTO checkpoints (source_key, sync_state, updated_at, last_sync_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (source_key) DO UPDATE SET sync_state = excluded.sync_state, updated_at = excluded.updated_at, last_sync_at = excluded.last_sync_at`,
      ).run(sourceKey, syncState, at, at)
      return added
    })
  }

  resetSyncState(sourceKey: string): void {
    this.db.prepare("UPDATE checkpoints SET sync_state = NULL, updated_at = ? WHERE source_key = ?").run(this.now(), sourceKey)
  }

  markSourceError(sourceKey: string, code: string | null): void {
    const at = this.now()
    this.db.prepare(
      `INSERT INTO checkpoints (source_key, sync_state, updated_at, last_error_code) VALUES (?, NULL, ?, ?)
       ON CONFLICT (source_key) DO UPDATE SET last_error_code = excluded.last_error_code, updated_at = excluded.updated_at`,
    ).run(sourceKey, at, code)
  }

  due(limit = 50): QueueItem[] {
    const rows = this.db.prepare(
      "SELECT * FROM items WHERE state IN ('NEW', 'FETCHED', 'UNCERTAIN', 'RECEIVING') AND next_attempt_at <= ? ORDER BY created_at, item_key LIMIT ?",
    ).all(this.now(), limit) as Row[]
    return rows.map(toItem)
  }

  get(sourceKey: string, itemKey: string): QueueItem | null {
    const row = this.db.prepare("SELECT * FROM items WHERE source_key = ? AND item_key = ?").get(sourceKey, itemKey) as Row | undefined
    return row ? toItem(row) : null
  }

  getMime(sourceKey: string, itemKey: string): Buffer | null {
    const row = this.db.prepare("SELECT mime FROM items WHERE source_key = ? AND item_key = ?").get(sourceKey, itemKey) as Row | undefined
    return row?.mime ? Buffer.from(row.mime as Uint8Array) : null
  }

  storeMime(sourceKey: string, itemKey: string, mime: Buffer, receivedAt: string | null): void {
    this.db.prepare(
      "UPDATE items SET mime = ?, received_at = ?, state = 'FETCHED', attempts = 0, next_attempt_at = 0, last_error = NULL, updated_at = ? WHERE source_key = ? AND item_key = ?",
    ).run(mime, receivedAt, this.now(), sourceKey, itemKey)
  }

  setState(sourceKey: string, itemKey: string, state: ItemState, extra: { platformId?: string | null } = {}): void {
    const sets = ["state = ?", "updated_at = ?", "next_attempt_at = 0"]
    const values: Array<string | number | null> = [state, this.now()]
    if (extra.platformId !== undefined) {
      sets.push("platform_id = ?")
      values.push(extra.platformId)
    }
    if (state === "ACKED") sets.push("mime = NULL", "last_error = NULL")
    this.db.prepare(`UPDATE items SET ${sets.join(", ")} WHERE source_key = ? AND item_key = ?`).run(...values, sourceKey, itemKey)
  }

  // Повтор позже: экспоненциальная пауза со случайным разбросом.
  defer(sourceKey: string, itemKey: string, error: string, delayMs: number): void {
    this.db.prepare(
      "UPDATE items SET attempts = attempts + 1, last_error = ?, next_attempt_at = ?, updated_at = ? WHERE source_key = ? AND item_key = ?",
    ).run(error, this.now() + delayMs, this.now(), sourceKey, itemKey)
  }

  fail(sourceKey: string, itemKey: string, error: string): void {
    this.db.prepare(
      "UPDATE items SET state = 'FAILED', attempts = attempts + 1, last_error = ?, updated_at = ? WHERE source_key = ? AND item_key = ?",
    ).run(error, this.now(), sourceKey, itemKey)
  }

  // Команда retry: вернуть ошибочные элементы в обработку.
  retryFailed(): number {
    const result = this.db.prepare(
      "UPDATE items SET state = CASE WHEN mime IS NULL THEN 'NEW' ELSE 'FETCHED' END, next_attempt_at = 0, updated_at = ? WHERE state = 'FAILED'",
    ).run(this.now())
    return Number(result.changes)
  }

  markSuccess(sourceKey: string): void {
    this.db.prepare("UPDATE checkpoints SET last_success_at = ?, last_error_code = NULL WHERE source_key = ?").run(this.now(), sourceKey)
  }

  addQuarantine(entry: { sha256: string; fileName: string; sourceKey: string; itemKey: string; signature: string | null }): void {
    this.db.prepare(
      "INSERT OR IGNORE INTO quarantine (sha256, file_name, source_key, item_key, signature, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(entry.sha256, entry.fileName, entry.sourceKey, entry.itemKey, entry.signature, this.now())
  }

  counts(): QueueCounts {
    const rows = this.db.prepare("SELECT state, COUNT(*) AS n FROM items GROUP BY state").all() as Row[]
    const by = new Map(rows.map((row) => [String(row.state), Number(row.n)]))
    const quarantined = Number((this.db.prepare("SELECT COUNT(*) AS n FROM quarantine").get() as Row).n)
    return {
      pending: (by.get("NEW") ?? 0) + (by.get("FETCHED") ?? 0) + (by.get("RECEIVING") ?? 0),
      uncertain: by.get("UNCERTAIN") ?? 0,
      failed: by.get("FAILED") ?? 0,
      quarantined,
      acked: by.get("ACKED") ?? 0,
    }
  }

  sources(): Array<{ key: string; lastSyncAt: string | null; lastSuccessAt: string | null; lastErrorCode: string | null }> {
    const rows = this.db.prepare("SELECT source_key, last_sync_at, last_success_at, last_error_code FROM checkpoints ORDER BY source_key").all() as Row[]
    const iso = (value: unknown) => (value === null || value === undefined ? null : new Date(Number(value)).toISOString())
    return rows.map((row) => ({
      key: String(row.source_key),
      lastSyncAt: iso(row.last_sync_at),
      lastSuccessAt: iso(row.last_success_at),
      lastErrorCode: (row.last_error_code as string | null) ?? null,
    }))
  }

  recordError(entry: Omit<ErrorEntry, "attempts" | "occurredAt" | "resolvedAt">): void {
    const at = new Date(this.now()).toISOString()
    this.db.prepare(
      `INSERT INTO errors (key, stage, code, message, source_key, item_key, attempts, occurred_at, resolved_at, reported)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, NULL, 0)
       ON CONFLICT (key) DO UPDATE SET code = excluded.code, message = excluded.message, attempts = errors.attempts + 1,
         occurred_at = excluded.occurred_at, resolved_at = NULL, reported = 0`,
    ).run(entry.key, entry.stage, entry.code, entry.message, entry.sourceKey, entry.itemKey, at)
  }

  resolveErrors(prefix: string): void {
    this.db.prepare("UPDATE errors SET resolved_at = ?, reported = 0 WHERE key LIKE ? AND resolved_at IS NULL")
      .run(new Date(this.now()).toISOString(), `${prefix}%`)
  }

  unreportedErrors(limit = 100): ErrorEntry[] {
    const rows = this.db.prepare("SELECT * FROM errors WHERE reported = 0 ORDER BY occurred_at LIMIT ?").all(limit) as Row[]
    return rows.map((row) => ({
      key: String(row.key),
      stage: row.stage as ErrorEntry["stage"],
      code: String(row.code),
      message: String(row.message),
      sourceKey: (row.source_key as string | null) ?? null,
      itemKey: (row.item_key as string | null) ?? null,
      attempts: Number(row.attempts),
      occurredAt: String(row.occurred_at),
      resolvedAt: (row.resolved_at as string | null) ?? null,
    }))
  }

  markReported(keys: string[]): void {
    const update = this.db.prepare("UPDATE errors SET reported = 1 WHERE key = ?")
    this.transaction(() => keys.forEach((key) => update.run(key)))
  }

  openErrors(): ErrorEntry[] {
    return this.unreportedErrors(1000).concat(
      (this.db.prepare("SELECT * FROM errors WHERE reported = 1 AND resolved_at IS NULL").all() as Row[]).map((row) => ({
        key: String(row.key),
        stage: row.stage as ErrorEntry["stage"],
        code: String(row.code),
        message: String(row.message),
        sourceKey: (row.source_key as string | null) ?? null,
        itemKey: (row.item_key as string | null) ?? null,
        attempts: Number(row.attempts),
        occurredAt: String(row.occurred_at),
        resolvedAt: null,
      })),
    ).filter((entry) => entry.resolvedAt === null)
  }
}

"use client"

import { useCallback, useEffect, useState, type ElementType } from "react"
import Link from "next/link"
import { Clock, Inbox, RefreshCw, ShieldAlert, TriangleAlert, Wifi, WifiOff } from "lucide-react"
import { HeroStat, SectionHero } from "@/components/mail/section-hero"
import { formatDateTime, reasonText } from "@/components/mail/mail-shared"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Reveal, StaggerList } from "@/components/ui/motion"
import type { ConnectorSnapshot, ConnectorStatus } from "@/lib/mail/read/connector-status"
import { cn } from "@/lib/utils"

/** Heartbeat приходит раз в минуту (docs/CONNECTOR.md, п. 5.5); порог платформы для «нет сигнала» пока не задан, берём 5 минут. */
const STALE_MINUTES = 5
const REFRESH_MS = 30_000
const CLOCK_MS = 15_000

type Heartbeat = ConnectorSnapshot["heartbeats"][number]
type Tone = "ok" | "warn" | "bad" | "idle"

type Verdict = { label: string; hint: string; tone: Tone; icon: ElementType }

const STAGE_LABELS: Record<string, string> = {
  FETCH: "Получение почты",
  PARSE: "Разбор письма",
  SCAN: "Антивирусная проверка",
  SEND: "Передача на платформу",
  FILE: "Работа с файлами",
  CONFIG: "Настройка",
}

const SOURCE_KINDS: Record<string, string> = {
  EXCHANGE_MAILBOX: "Корпоративный почтовый ящик",
  JOURNAL_DIRECTORY: "Каталог журнала",
  ARCHIVE_IMPORT: "Импорт архива",
}

const TONE_TEXT: Record<Tone, string> = {
  ok: "text-success",
  warn: "text-warning",
  bad: "text-destructive",
  idle: "text-muted-foreground",
}

const TONE_STRIPE: Record<Tone, string> = {
  ok: "before:bg-success",
  warn: "before:bg-warning",
  bad: "before:bg-destructive",
  idle: "before:bg-[#4d5348]",
}

function ageMinutes(iso: string, nowMs: number) {
  return Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 60_000))
}

function agoText(iso: string | null, nowMs: number): string {
  if (!iso) return "нет данных"
  const minutes = ageMinutes(iso, nowMs)
  if (minutes < 1) return "только что"
  if (minutes < 60) return `${minutes} мин назад`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} ч ${minutes % 60} мин назад`
  return `${Math.floor(hours / 24)} дн. назад`
}

function verdictOf(heartbeat: Heartbeat, nowMs: number, staleMinutes: number): Verdict {
  const minutes = ageMinutes(heartbeat.receivedAt, nowMs)
  if (minutes > staleMinutes) {
    return { label: "Нет связи", hint: `Сигнала нет дольше ${staleMinutes} минут`, tone: "bad", icon: WifiOff }
  }
  if (heartbeat.status === "STOPPING") return { label: "Останавливается", hint: "Служба останавливается штатно", tone: "warn", icon: Clock }
  if (heartbeat.status === "DEGRADED") return { label: "Работает с ошибками", hint: "Обмен идёт, но есть ошибки", tone: "warn", icon: TriangleAlert }
  return { label: "В сети", hint: "Служба отвечает", tone: "ok", icon: Wifi }
}

const clockFormat = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Novosibirsk" })

export function ConnectorPanel({ snapshot: initialSnapshot, failure: initialFailure }: { snapshot: ConnectorSnapshot | null; failure: string }) {
  const [snapshot, setSnapshot] = useState(initialSnapshot)
  const [failure, setFailure] = useState(initialFailure)
  const [staleMinutes, setStaleMinutes] = useState(STALE_MINUTES)
  const [pending, setPending] = useState(false)
  const [tick, setTick] = useState<number | null>(null)

  // Кнопка «Обновить статус» и автообновление читают состояние через API, без перезагрузки страницы (п. 5.3 handoff).
  const refreshNow = useCallback(async () => {
    setPending(true)
    try {
      const response = await fetch(`/api/admin/connector/status?staleMinutes=${STALE_MINUTES}`, {
        credentials: "include",
        cache: "no-store",
      })
      if (!response.ok) {
        setFailure(response.status === 404 ? "Панель почтового шлюза недоступна для вашей учётной записи." : "Не удалось обновить состояние почтового шлюза.")
        return
      }
      const body = (await response.json()) as ConnectorStatus
      setSnapshot(body)
      setStaleMinutes(body.staleMinutes ?? STALE_MINUTES)
      setFailure("")
      setTick(Date.now())
    } catch {
      setFailure("Нет связи с сервером: состояние почтового шлюза не обновлено.")
    } finally {
      setPending(false)
    }
  }, [])

  useEffect(() => {
    const clock = window.setInterval(() => setTick(Date.now()), CLOCK_MS)
    const refresh = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshNow()
    }, REFRESH_MS)
    return () => {
      window.clearInterval(clock)
      window.clearInterval(refresh)
    }
  }, [refreshNow])

  const generatedMs = snapshot ? Date.parse(snapshot.generatedAt) : 0
  const nowMs = Math.max(tick ?? 0, generatedMs)

  const verdicts = snapshot ? snapshot.heartbeats.map((item) => verdictOf(item, nowMs, staleMinutes)) : []
  const overall: Verdict =
    verdicts.find((item) => item.tone === "bad") ??
    verdicts.find((item) => item.tone === "warn") ??
    verdicts[0] ?? { label: "Данных нет", hint: "Почтовый шлюз ещё не присылал состояние", tone: "idle", icon: WifiOff }
  const OverallIcon = overall.icon
  const lost = verdicts.filter((item) => item.tone === "bad").length
  const overallHint =
    verdicts.length > 1 && overall.tone !== "ok" && overall.tone !== "idle"
      ? `Требуют внимания: ${verdicts.filter((item) => item.tone !== "ok").length} из ${verdicts.length}${lost > 0 ? `, без связи: ${lost}` : ""}`
      : overall.hint
  const queueTotal = snapshot
    ? snapshot.heartbeats.reduce((sum, item) => sum + item.queue.pending + item.queue.uncertain + item.queue.failed + item.queue.quarantined, 0)
    : 0

  const actions = (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-xs text-primary-foreground/80 tabular-nums" aria-live="off">
        {snapshot ? `Обновлено в ${clockFormat.format(new Date(generatedMs))}` : "Не обновлялось"}
      </p>
      <Button
        type="button"
        variant="outline"
        className="min-h-11 min-w-11 border-primary-foreground/30 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
        onClick={refreshNow}
        disabled={pending}
      >
        <RefreshCw className={cn(pending && "animate-spin")} aria-hidden="true" />
        Обновить
      </Button>
    </div>
  )

  return (
    <div className="space-y-6">
      <SectionHero
        eyebrow="Переписка · служба"
        title="Почтовый шлюз"
        description="Состояние службы, которая забирает письма из корпоративного почтового ящика и передаёт их на платформу. Страница обновляется каждые 30 секунд."
        actions={actions}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-primary-foreground/15 bg-primary-foreground/10 px-4 py-3">
            <p className="text-xs text-primary-foreground/75">Состояние службы</p>
            <p className="mt-0.5 flex items-center gap-2 text-xl font-semibold" role="status">
              <OverallIcon className="size-5 shrink-0" aria-hidden="true" />
              {overall.label}
            </p>
            <p className="mt-0.5 text-xs text-primary-foreground/70">{overallHint}</p>
          </div>
          <dl className="contents">
            <HeroStat label="Размер очереди" value={queueTotal} hint="писем и файлов у шлюза" />
            <HeroStat label="Открытых ошибок" value={snapshot?.openErrors ?? 0} />
            <HeroStat label="В карантине и отказе" value={snapshot?.quarantine.total ?? 0} hint="вложений на платформе" />
          </dl>
        </div>
      </SectionHero>

      {failure ? (
        <div className="space-y-3 rounded-xl border border-destructive/30 bg-card p-4" role="alert">
          <p className="text-sm text-destructive">{failure}</p>
          <Button type="button" variant="outline" className="min-h-11" onClick={refreshNow} disabled={pending}>
            <RefreshCw aria-hidden="true" />
            Повторить
          </Button>
        </div>
      ) : null}

      {snapshot && snapshot.heartbeats.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <WifiOff aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>Почтовый шлюз ещё не выходил на связь</EmptyTitle>
            <EmptyDescription>
              Состояние появится после первого сигнала службы. Подключение описано в docs/CONNECTOR-CONNECTION.md.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}

      {snapshot && snapshot.heartbeats.length > 0 ? (
        <StaggerList as="ul" trigger="mount" className="grid grid-cols-1 gap-4 xl:grid-cols-2" aria-label="Почтовые шлюзы">
          {snapshot.heartbeats.map((heartbeat, index) => (
            <li key={heartbeat.connectorId} className="min-w-0">
              <HeartbeatCard heartbeat={heartbeat} verdict={verdicts[index]} nowMs={nowMs} />
            </li>
          ))}
        </StaggerList>
      ) : null}

      {snapshot ? (
        <>
          <Reveal as="section" aria-labelledby="connector-errors" className="space-y-3">
            <h2 id="connector-errors" className="text-lg font-semibold">
              Последние ошибки <span className="text-sm font-normal text-muted-foreground tabular-nums">(открытых: {snapshot.openErrors})</span>
            </h2>
            {snapshot.errors.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Почтовый шлюз ошибок не присылал.</p>
            ) : (
              <ul className="space-y-2">
                {snapshot.errors.map((error) => (
                  <li
                    key={error.id}
                    className={cn(
                      "relative overflow-hidden rounded-xl border border-border bg-card py-3 pl-5 pr-4 text-sm before:absolute before:inset-y-0 before:left-0 before:w-1.5",
                      error.resolvedAt ? "before:bg-border" : "before:bg-warning",
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                      <p className="font-medium">
                        {STAGE_LABELS[error.stage] ?? error.stage} · <span className="font-mono text-xs">{error.code}</span>
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums">{formatDateTime(error.occurredAt)}</p>
                    </div>
                    <p className="mt-1 break-words text-muted-foreground">{error.message}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground tabular-nums">
                      <span>{error.connectorId}</span>
                      {error.sourceKey ? <span>источник {error.sourceKey}</span> : null}
                      <span>попыток: {error.attempts}</span>
                      <span className={error.resolvedAt ? "text-success" : "text-warning"}>
                        {error.resolvedAt ? `Устранена ${formatDateTime(error.resolvedAt)}` : "Не устранена"}
                      </span>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Reveal>

          <Reveal as="section" aria-labelledby="connector-quarantine" className="space-y-3">
            <h2 id="connector-quarantine" className="text-lg font-semibold">
              Карантин файлов <span className="text-sm font-normal text-muted-foreground tabular-nums">(всего: {snapshot.quarantine.total})</span>
            </h2>
            <p className="text-sm text-muted-foreground">
              Заражённые файлы остаются на ВМ почтового шлюза, на платформе хранятся только сведения о них. Такие вложения скачать нельзя.
            </p>
            {snapshot.quarantine.items.length === 0 ? (
              <Empty className="border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ShieldAlert aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>Карантин пуст</EmptyTitle>
                  <EmptyDescription>Все принятые вложения прошли проверку.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="space-y-2">
                {snapshot.quarantine.items.map((item) => (
                  <li
                    key={item.id}
                    className="relative flex flex-col gap-2 overflow-hidden rounded-xl border border-border bg-card py-3 pl-5 pr-4 text-sm before:absolute before:inset-y-0 before:left-0 before:w-1.5 before:bg-destructive sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="break-words font-medium">{item.fileName}</p>
                      <p className="text-xs text-muted-foreground">
                        {item.state === "QUARANTINED" || item.scanStatus === "INFECTED" ? "Карантин" : "Отказ"}
                        {reasonText(item.reason) ? `: ${reasonText(item.reason)}` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Письмо: {item.subject || "без темы"} · <span className="tabular-nums">{formatDateTime(item.createdAt)}</span>
                      </p>
                    </div>
                    <Button asChild variant="outline" className="min-h-11 shrink-0">
                      <Link href={`/admin/mail/queue?message=${item.messageId}`} aria-label={`Открыть письмо с вложением ${item.fileName}`}>
                        <Inbox aria-hidden="true" />
                        Открыть письмо
                      </Link>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Reveal>

          <p className="text-sm text-muted-foreground tabular-nums">
            Последнее письмо принято платформой: {snapshot.lastMessageAt ? `${formatDateTime(snapshot.lastMessageAt)} (${agoText(snapshot.lastMessageAt, nowMs)})` : "писем ещё не было"}.
          </p>
        </>
      ) : null}
    </div>
  )
}

function HeartbeatCard({ heartbeat, verdict, nowMs }: { heartbeat: Heartbeat; verdict: Verdict; nowMs: number }) {
  const Icon = verdict.icon
  const queue: Array<[string, number]> = [
    ["В очереди на передачу", heartbeat.queue.pending],
    ["Результат неизвестен", heartbeat.queue.uncertain],
    ["Закончились ошибкой", heartbeat.queue.failed],
    ["В карантине на ВМ", heartbeat.queue.quarantined],
  ]
  return (
    <article
      className={cn(
        "relative h-full space-y-4 overflow-hidden rounded-2xl border border-border bg-card py-5 pl-7 pr-5 shadow-sm before:absolute before:inset-y-0 before:left-0 before:w-1.5",
        TONE_STRIPE[verdict.tone],
      )}
      aria-label={`Почтовый шлюз ${heartbeat.connectorId}`}
    >
      <header className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="break-all font-semibold">{heartbeat.connectorId}</h2>
          <p className={cn("flex items-center gap-1.5 text-sm font-semibold", TONE_TEXT[verdict.tone])}>
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            {verdict.label}
          </p>
        </div>
        <p className="text-sm text-muted-foreground tabular-nums">
          Последний сигнал: {agoText(heartbeat.receivedAt, nowMs)} ({formatDateTime(heartbeat.receivedAt)})
        </p>
      </header>

      <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Последняя успешная обработка</dt>
          <dd className="tabular-nums">{heartbeat.lastSuccessAt ? `${formatDateTime(heartbeat.lastSuccessAt)} (${agoText(heartbeat.lastSuccessAt, nowMs)})` : "ещё не было"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Версия и запуск</dt>
          <dd className="tabular-nums">
            {heartbeat.version} · с {formatDateTime(heartbeat.startedAt)}
          </dd>
        </div>
      </dl>

      <section aria-label="Очередь почтового шлюза">
        <h3 className="mb-2 text-sm font-semibold">Очередь</h3>
        <dl className="grid grid-cols-2 gap-2">
          {queue.map(([label, value]) => (
            <div key={label} className="rounded-lg border border-border/70 bg-background px-3 py-2">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className={cn("text-xl font-semibold tabular-nums", value > 0 && label !== "В очереди на передачу" && "text-warning")}>{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {heartbeat.sources.length > 0 ? (
        <section aria-label="Источники почты">
          <h3 className="mb-2 text-sm font-semibold">Источники</h3>
          <ul className="space-y-1.5 text-sm">
            {heartbeat.sources.map((source) => (
              <li key={source.key} className="rounded-lg border border-border/70 bg-background px-3 py-2">
                <p className="font-medium">
                  {source.key} <span className="text-xs font-normal text-muted-foreground">{SOURCE_KINDS[source.kind] ?? source.kind}</span>
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  Синхронизация: {source.lastSyncAt ? `${agoText(source.lastSyncAt, nowMs)}` : "ещё не было"}
                  {source.lastErrorCode ? ` · ошибка ${source.lastErrorCode}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  )
}

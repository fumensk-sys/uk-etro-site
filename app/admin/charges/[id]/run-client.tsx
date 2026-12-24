"use client"

import { ArrowRightLeft, Calculator, ChevronDown, Download, TriangleAlert } from "lucide-react"
import Link from "next/link"
import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { IdCell, MoneyCell, PeriodCell, ReadingCell, StatusCell } from "@/components/billing/cells"
import { BillingTabs } from "@/components/meters/billing-tabs"
import {
  buildLineBreakdown,
  runTotals,
  type BreakdownSlice,
  type LineBreakdown,
  type TariffInfo,
} from "@/components/meters/charge-breakdown"
import { componentLabel, shortDate } from "@/components/meters/format"
import { requestJson } from "@/components/meters/http"
import { issueAction, issueInfo, issueTitle } from "@/components/meters/issues"
import { MeterModal } from "@/components/meters/modal"
import { ReadingDialog } from "@/components/meters/reading-dialog"
import { ListSkeleton, LoadError, MetersHero } from "@/components/meters/summary-hero"
import { dateTimeRu, statusBar } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import { Collapsible, Reveal, StaggerList } from "@/components/ui/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusBadge } from "@/components/ui/status-badge"
import { DisplayHeadingText } from "@/components/ui/typography-helpers"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  NBSP,
  formatCoefficientRu,
  formatMoneyRu,
  formatPercentRu,
  formatReadingRu,
} from "@/lib/billing/format-cells"
import type { MeterScreenAccess } from "@/lib/billing/page-access"
import { cn } from "@/lib/utils"
import { MISSING_PERIOD_LABELS, TARIFF_SPLIT_LABELS, type ChargeLine, type ChargeRun } from "../types"

type TariffApi = {
  id: string
  version: number
  price: string | null
  vatRate: string
  priceWithVat: string | null
  validFrom: string
  validTo: string | null
  component: string
}

type ReadingTarget = { line: ChargeLine; boundaryDate: string | null }

const NUM = "text-right tabular-nums whitespace-nowrap"
const STICKY_CELL = "sticky left-0 z-10 bg-card shadow-[2px_0_6px_-2px_rgb(52_44_30_/_0.08)]"
const STICKY_SUNKEN = "sticky left-0 z-10 bg-[var(--surface-sunken)] shadow-[2px_0_6px_-2px_rgb(52_44_30_/_0.1)]"

function sliceDates(slice: BreakdownSlice) {
  if (slice.from && slice.to) return `${shortDate(slice.from)} – ${shortDate(slice.to)}`
  if (slice.tariffFrom && slice.tariffTo) return `${shortDate(slice.tariffFrom)} – ${shortDate(slice.tariffTo)}`
  if (slice.tariffFrom) return `с ${shortDate(slice.tariffFrom)}`
  if (slice.tariffTo) return `до ${shortDate(slice.tariffTo)}`
  return `версия тарифа ${slice.tariffVersion}`
}

function formulaText(slice: BreakdownSlice, hasValues: boolean, unit: string) {
  const consumption = formatReadingRu(slice.consumption, { unit }) ?? "—"
  const coeff = formatCoefficientRu(slice.coefficient) ?? "1"
  if (hasValues && slice.current !== null && slice.previous !== null) {
    const cur = formatReadingRu(slice.current) ?? "—"
    const prev = formatReadingRu(slice.previous) ?? "—"
    return `(${cur} − ${prev}) × ${coeff} = ${consumption}`
  }
  if (slice.coefficient) return `${consumption} · коэфф. ×${coeff}`
  return consumption
}

function formatPriceText(value: string | null) {
  return formatReadingRu(value, { minFractionDigits: 2, maxFractionDigits: 4 }) ?? "—"
}

function excludedBadgeText(count: number) {
  return `Не вошли в итог: ${count} стр.`
}

const COMPONENT_ORDER: Record<string, number> = { "": 0, water: 1, wastewater: 2 }

/** Порядок строк: по помещению, ресурсу, прибору; составляющие воды — питьевая, затем водоотведение. */
function lineOrder(line: ChargeLine) {
  return [
    line.premise ? `0-${line.premise.number.padStart(6, "0")}` : "1",
    line.meter.resourceLabel,
    line.meter.serialNumber,
    String(COMPONENT_ORDER[line.component] ?? 9),
  ].join("|")
}

function premiseText(line: ChargeLine) {
  return line.premise ? `Помещение ${line.premise.number}` : "Без помещения"
}

function IssueBlock({ line, canSubmit, onReading }: { line: ChargeLine; canSubmit: boolean; onReading: (target: ReadingTarget) => void }) {
  const action = issueAction(line, canSubmit)
  return (
    <div className="space-y-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm" role="note" data-testid="charge-line-issue">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status="reading_missing" label="Не рассчитано" />
        <span className="font-medium text-warning">{issueTitle(line.issueCode, line.issueMessage)}</span>
      </div>
      <p className="text-foreground/85">{issueInfo(line.issueCode).hint}</p>
      {line.issueMessage && line.issueMessage !== issueInfo(line.issueCode).title ? (
        <p className="text-xs text-muted-foreground">Сообщение расчёта: {line.issueMessage}</p>
      ) : null}
      <p className="text-foreground/85">Сумма не рассчитана и в итог не входит — ноль (0,00{NBSP}₽) вместо неё не подставляется.</p>
      {action ? (
        action.kind === "reading" ? (
          <Button type="button" size="lg" onClick={() => onReading({ line, boundaryDate: action.boundaryDate })}>
            {action.label}
          </Button>
        ) : (
          <Button asChild size="lg" variant="outline">
            <Link href={action.href}>{action.label}</Link>
          </Button>
        )
      ) : null}
    </div>
  )
}

function ChangeNote({ date }: { date: string | null }) {
  return (
    <p className="flex items-center gap-2 text-sm font-medium text-info">
      <ArrowRightLeft className="size-4 shrink-0" aria-hidden="true" />
      Тариф сменился {date ? <span className="tabular-nums">{shortDate(date)}</span> : "внутри периода"}
    </p>
  )
}

function FormulaSegmentsPanel({ line, breakdown }: { line: ChargeLine; breakdown: LineBreakdown }) {
  const sharePercent = breakdown.share ? formatPercentRu(breakdown.share.percent) : null
  const meterConsumption = formatReadingRu(line.details.meterConsumption, { unit: line.unit })
  const lineConsumption = formatReadingRu(line.consumption, { unit: line.unit })

  return (
    <div className="space-y-3 rounded-lg border border-border/80 bg-[var(--surface-sunken)]/70 p-3 text-sm" data-testid="charge-formula-details">
      {breakdown.slices.length > 0 ? (
        <div className="space-y-2.5">
          {breakdown.slices.map((slice, index) => (
            <Fragment key={slice.key}>
              {index > 0 && breakdown.tariffChanges[index - 1] !== null ? <ChangeNote date={breakdown.tariffChanges[index - 1]} /> : null}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-border/70 bg-card p-3 sm:grid-cols-3">
                <div className="col-span-2 sm:col-span-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-border/60 pb-1.5">
                  <dt className="text-xs font-medium text-muted-foreground">
                    {breakdown.slices.length > 1 ? `Тарифный участок ${index + 1}` : "Тарифный участок"}
                  </dt>
                  <dd className="font-medium tabular-nums">{sliceDates(slice)}</dd>
                </div>
                <div className="col-span-2 sm:col-span-3">
                  <dt className="text-xs text-muted-foreground">Формула расхода (текущее − предыдущее) × коэфф.</dt>
                  <dd className="mt-0.5 font-mono text-sm tabular-nums text-foreground">
                    {formulaText(slice, breakdown.hasValues, line.unit)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Тариф без НДС</dt>
                  <dd className="tabular-nums">{formatPriceText(slice.priceNet)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Ставка НДС</dt>
                  <dd className="tabular-nums">{formatPercentRu(slice.vatRate) ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Тариф с НДС</dt>
                  <dd className="tabular-nums">{formatPriceText(slice.priceGross)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Сумма без НДС</dt>
                  <dd className="tabular-nums">{formatMoneyRu(slice.amountNet) ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">НДС</dt>
                  <dd className="tabular-nums">{formatMoneyRu(slice.amountVat) ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Сумма с НДС</dt>
                  <dd className="font-semibold tabular-nums">{formatMoneyRu(slice.amountGross) ?? "—"}</dd>
                </div>
              </dl>
            </Fragment>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground">Расшифровка по тарифным участкам не сохранена в расчёте.</p>
      )}
      {breakdown.share ? (
        <p className="rounded-md bg-card px-3 py-2 text-sm tabular-nums text-foreground">
          Доля помещения {line.premise?.number ?? ""}: <span className="font-semibold">{sharePercent}</span> от расхода общего прибора{" "}
          {meterConsumption ?? "—"} = <span className="font-semibold">{lineConsumption ?? "—"}</span>.
        </p>
      ) : null}
      {line.status === "UNASSIGNED" ? (
        <p className="text-sm text-muted-foreground">Прибор здания: расход учтён, арендатору не начисляется и в итог не входит.</p>
      ) : null}
      {breakdown.carriedOver.length > 0 ? (
        <p className="text-sm text-muted-foreground">Включены периоды без показаний: {breakdown.carriedOver.join(", ")}.</p>
      ) : null}
    </div>
  )
}

export function RunClient({ access, runId }: { access: MeterScreenAccess; runId: string }) {
  const [run, setRun] = useState<ChargeRun | null>(null)
  const [lines, setLines] = useState<ChargeLine[]>([])
  const [tariffs, setTariffs] = useState<Map<string, TariffInfo> | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState<{ text: string; link?: boolean } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [issuesOnly, setIssuesOnly] = useState(false)
  const [reading, setReading] = useState<ReadingTarget | null>(null)
  const [open, setOpen] = useState<Record<string, boolean>>({})

  const base = `/api/charges/${encodeURIComponent(runId)}`

  const load = useCallback(async () => {
    const [result, tariffResult] = await Promise.all([
      requestJson<{ run: ChargeRun; lines: ChargeLine[] }>(base),
      requestJson<{ items: TariffApi[] }>("/api/tariffs?history=true"),
    ])
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError("")
    setRun(result.data.run)
    setLines(result.data.lines)
    setTariffs(
      tariffResult.ok ? new Map(tariffResult.data.items.map((item) => [item.id, { ...item, price: item.price } satisfies TariffInfo])) : new Map(),
    )
  }, [base])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- расчёт загружается при открытии
    void load()
  }, [load])

  const breakdowns = useMemo(
    () => (tariffs ? lines.map((line) => buildLineBreakdown(line, tariffs)) : []),
    [lines, tariffs],
  )
  const totals = useMemo(
    () => (run ? runTotals(run.totalAmount, breakdowns, run.rules.priceBasis ?? "GROSS") : null),
    [run, breakdowns],
  )
  const issueMeters = useMemo(() => new Set(lines.filter((line) => line.status === "ISSUE").map((line) => line.meter.id)).size, [lines])
  const changeDates = useMemo(
    () => [...new Set(breakdowns.flatMap((item) => item.tariffChanges).filter((date): date is string => Boolean(date)))].sort(),
    [breakdowns],
  )

  const toggleLine = useCallback((id: string) => {
    setOpen((state) => ({ ...state, [id]: !state[id] }))
  }, [])

  if (error && !run) {
    return (
      <div className="space-y-3">
        <Link href="/admin/charges" className="inline-flex min-h-11 items-center text-sm text-primary underline">
          ← К расчётам
        </Link>
        <LoadError message={error} onRetry={() => void load()} />
      </div>
    )
  }
  if (!run || !tariffs || !totals) {
    return (
      <div className="space-y-6" aria-busy="true">
        <Skeleton variant="shimmer" className="h-44 rounded-xl" />
        <ListSkeleton rows={4} />
      </div>
    )
  }

  const items = lines
    .map((line, index) => ({ line, breakdown: breakdowns[index] }))
    .sort((a, b) => lineOrder(a.line).localeCompare(lineOrder(b.line), "ru", { numeric: true }))
  const visible = issuesOnly ? items.filter((item) => item.line.status === "ISSUE") : items
  const totalMoney = formatMoneyRu(run.totalAmount) ?? "—"
  const totalNet = formatMoneyRu(totals.net)
  const totalVat = formatMoneyRu(totals.vat)
  const changeText = changeDates.length > 0 ? `Тариф сменился ${changeDates.map(shortDate).join(", ")}` : null

  const actions = (
    <>
      {access.canManageBilling && run.status === "DRAFT" ? (
        <Button type="button" size="lg" onClick={() => setConfirming(true)}>
          Подтвердить расчёт
        </Button>
      ) : null}
      {(["xlsx", "csv"] as const).map((format) => (
        <Button key={format} asChild variant="outline" size="lg">
          <a href={`${base}/export?format=${format}`}>
            <Download aria-hidden="true" />
            Скачать {format.toUpperCase()}
          </a>
        </Button>
      ))}
    </>
  )

  return (
    <div className="space-y-6 pb-20 md:pb-0">
      <BillingTabs active="/admin/charges" showBilling />
      <Link href="/admin/charges" className="inline-flex min-h-11 items-center text-sm text-primary underline">
        ← К расчётам
      </Link>
      <MetersHero
        title={
          <h1 className="font-display text-2xl leading-[1.15] tracking-tight sm:text-[1.75rem]">
            <DisplayHeadingText text={`${run.building.name}, ${run.periodLabel}`} />
          </h1>
        }
        description={`Правила: ${TARIFF_SPLIT_LABELS[run.rules.tariffSplit]}; ${MISSING_PERIOD_LABELS[run.rules.missingPeriod]}.`}
        stats={[
          {
            label: "Итого к начислению",
            value: totalMoney,
            hint: totalNet && totalVat ? `без НДС ${totalNet}, НДС ${totalVat}` : "с НДС 22 %",
          },
          {
            label: "Приборов с ошибками данных",
            value: issueMeters,
            hint: run.issuesCount > 0 ? excludedBadgeText(run.issuesCount) : "все строки рассчитаны",
          },
          { label: "Строк в расчёте", value: run.linesCount, hint: `версия ${run.version}` },
        ]}
      />

      <div className="sticky top-[4.5rem] z-30 rounded-xl border bg-background/95 px-3 py-2 shadow-sm backdrop-blur-md xl:top-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <PeriodCell label={run.periodLabel} tariffChanged={changeDates.length > 0} />
            <span className="font-mono text-sm tabular-nums text-muted-foreground">версия {run.version}</span>
            <StatusCell status={run.status} label={run.statusLabel} />
            {changeText ? (
              <span className="hidden items-center gap-1.5 text-sm font-medium text-info sm:inline-flex">
                <ArrowRightLeft className="size-4" aria-hidden="true" />
                {changeText}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-lg font-semibold tabular-nums whitespace-nowrap">{totalMoney}</span>
            <div className="hidden gap-2 md:flex">{actions}</div>
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row md:hidden">{actions}</div>

      <p className="text-sm text-muted-foreground">
        Рассчитал {run.createdBy.name ?? "—"} <span className="tabular-nums">{dateTimeRu(run.createdAt)}</span>
        {run.confirmedBy ? (
          <>
            {" "}· подтвердил {run.confirmedBy.name ?? "—"} <span className="tabular-nums">{dateTimeRu(run.confirmedAt)}</span>
          </>
        ) : null}
        {run.note ? ` · ${run.note}` : ""}
      </p>

      {notice ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-success/30 bg-success/5 px-4 py-3 text-sm" role="status">
          <span>{notice.text}</span>
          {notice.link ? (
            <Link href="/admin/meters?tab=queue" className="inline-flex min-h-11 items-center font-medium text-primary underline">
              К проверке показаний
            </Link>
          ) : null}
        </p>
      ) : null}
      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}

      {run.issuesCount > 0 ? (
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" className="size-5" checked={issuesOnly} onChange={(event) => setIssuesOnly(event.target.checked)} />
          Только строки без начисления ({run.issuesCount})
        </label>
      ) : null}

      {/* Режим 1 (≥1024px): полная таблица в стиле Stripe с tfoot на surface-sunken и формулами по сегментам тарифа */}
      <div className="hidden lg:block" data-testid="charge-table-desktop">
        <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
          <Table aria-label="Расшифровка начислений по строкам расчёта">
            <TableHeader className="bg-[var(--surface-sunken)]">
              <TableRow className="hover:bg-transparent">
                <TableHead className="min-w-[14rem]">Помещение и прибор</TableHead>
                <TableHead>Участок</TableHead>
                <TableHead className="text-right">Расход / формула</TableHead>
                <TableHead className="text-right">Тариф с НДС</TableHead>
                <TableHead className="text-right">Сумма без НДС</TableHead>
                <TableHead className="text-right">Сумма с НДС</TableHead>
                <TableHead className="text-right">Детали</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map(({ line, breakdown }) => {
                const expanded = Boolean(open[line.id])
                const component = componentLabel(line.component)
                const isIssue = line.status === "ISSUE"
                const singleSlice = breakdown.slices.length === 1 ? breakdown.slices[0] : null
                const hasFormula = !isIssue && breakdown.slices.length > 0
                const shareLabel = breakdown.share ? `доля ${formatPercentRu(breakdown.share.percent)}` : null

                return (
                  <Fragment key={line.id}>
                    <TableRow className={cn(statusBar(line.status), expanded && "bg-[var(--surface-sunken)]/45")}>
                      <TableCell className="align-top whitespace-normal">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-foreground">{premiseText(line)}</span>
                            <StatusCell status={line.status} label={line.statusLabel} />
                          </div>
                          <IdCell
                            href={`/admin/meters/${encodeURIComponent(line.meter.id)}`}
                            title={line.meter.resourceLabel}
                            prefix="№"
                            value={line.meter.serialNumber}
                            subtitle={[component, shareLabel].filter(Boolean).join(" · ") || null}
                          />
                        </div>
                      </TableCell>
                      <TableCell className="align-top whitespace-normal">
                        {isIssue ? (
                          <span className="text-sm text-muted-foreground">—</span>
                        ) : singleSlice ? (
                          <PeriodCell range={sliceDates(singleSlice)} tariffChanged={breakdown.tariffChanges.length > 0} />
                        ) : breakdown.slices.length > 1 ? (
                          <PeriodCell
                            range={`${breakdown.slices.length} тарифных участка`}
                            tariffChanged={breakdown.tariffChanges.length > 0}
                          />
                        ) : (
                          <span className="text-sm text-muted-foreground">{run.periodLabel}</span>
                        )}
                      </TableCell>
                      <TableCell className={cn(NUM, "align-top")}>
                        {isIssue ? (
                          <ReadingCell value={null} />
                        ) : (
                          <ReadingCell
                            value={line.consumption}
                            unit={line.unit}
                            coefficient={singleSlice?.coefficient}
                            hint={
                              singleSlice && breakdown.hasValues && singleSlice.previous !== null && singleSlice.current !== null
                                ? `${formatReadingRu(singleSlice.previous)} → ${formatReadingRu(singleSlice.current)}`
                                : breakdown.share
                                  ? `из ${formatReadingRu(line.details.meterConsumption, { unit: line.unit })}`
                                  : null
                            }
                          />
                        )}
                      </TableCell>
                      <TableCell className={cn(NUM, "align-top")}>
                        {isIssue ? (
                          <span className="text-muted-foreground">—</span>
                        ) : singleSlice ? (
                          <div className="inline-flex flex-col items-end gap-0.5">
                            <span className="whitespace-nowrap font-medium tabular-nums">{formatPriceText(singleSlice.priceGross)}</span>
                            <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                              без НДС {formatPriceText(singleSlice.priceNet)} · НДС {formatPercentRu(singleSlice.vatRate) ?? "—"}
                            </span>
                          </div>
                        ) : breakdown.slices.length > 1 ? (
                          <span className="text-xs text-muted-foreground">по участкам</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className={cn(NUM, "align-top")}>
                        {isIssue ? (
                          <MoneyCell value={null} showMissingBadge={false} />
                        ) : (
                          <MoneyCell value={breakdown.total.net} currency={false} />
                        )}
                      </TableCell>
                      <TableCell className={cn(NUM, "align-top")}>
                        {isIssue ? (
                          <MoneyCell value={null} missingReason={issueTitle(line.issueCode, line.issueMessage)} />
                        ) : line.status === "OK" ? (
                          <MoneyCell
                            value={breakdown.total.gross}
                            emphasize
                            sublabel={
                              breakdown.total.vat !== null ? `в т.ч. НДС ${formatMoneyRu(breakdown.total.vat)}` : null
                            }
                          />
                        ) : (
                          <MoneyCell value={line.amount} sublabel="не входит в итог" />
                        )}
                      </TableCell>
                      <TableCell className="align-top text-right">
                        {hasFormula ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-10 gap-1.5"
                            aria-expanded={expanded}
                            aria-controls={`desktop-formula-${line.id}`}
                            data-testid={`charge-formula-toggle-${line.id}`}
                            onClick={() => toggleLine(line.id)}
                          >
                            <Calculator className="size-3.5" aria-hidden="true" />
                            Как посчитано
                            <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} aria-hidden="true" />
                          </Button>
                        ) : isIssue ? (
                          <span className="text-xs text-warning">Требует данных</span>
                        ) : null}
                      </TableCell>
                    </TableRow>

                    {isIssue ? (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={7} className="whitespace-normal bg-warning/[0.03]">
                          <IssueBlock line={line} canSubmit={access.canSubmit} onReading={setReading} />
                        </TableCell>
                      </TableRow>
                    ) : null}

                    {hasFormula && expanded ? (
                      <TableRow id={`desktop-formula-${line.id}`} className="hover:bg-transparent">
                        <TableCell colSpan={7} className="whitespace-normal bg-[var(--surface-sunken)]/40 py-3">
                          <FormulaSegmentsPanel line={line} breakdown={breakdown} />
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                )
              })}
            </TableBody>
            <TableFooter className="bg-[var(--surface-sunken)] border-t-2 border-border" data-testid="charge-tfoot-desktop">
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={4} className="py-3.5 text-base font-semibold">
                  Итого к начислению
                  {totalVat ? (
                    <span className="block text-xs font-normal text-muted-foreground tabular-nums">
                      в том числе НДС 22 %: {totalVat}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className={cn(NUM, "py-3.5")}>
                  <MoneyCell value={totals.net} emphasize />
                </TableCell>
                <TableCell className={cn(NUM, "py-3.5 text-base")}>
                  <MoneyCell value={totals.gross} emphasize />
                </TableCell>
                <TableCell className="py-3.5 text-right text-xs text-muted-foreground tabular-nums">
                  {lines.filter((line) => line.status === "OK").length} из {lines.length} стр.
                </TableCell>
              </TableRow>
              {run.issuesCount > 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={7} className="whitespace-normal border-t border-border/60 py-2.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
                      <StatusBadge status="reading_missing" label={excludedBadgeText(run.issuesCount)} />
                      <span className="text-muted-foreground">Нет данных для расчёта — ноль (0,00{NBSP}₽) вместо них не подставляется.</span>
                      {!issuesOnly ? (
                        <button
                          type="button"
                          className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4 hover:no-underline"
                          onClick={() => setIssuesOnly(true)}
                        >
                          Показать эти строки
                        </button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ) : null}
            </TableFooter>
          </Table>
        </div>
      </div>

      {/* Режим 2 (768–1023px): компактная таблица со sticky первой колонкой и раскрытием формулы «Как посчитано» */}
      <div className="hidden md:block lg:hidden" data-testid="charge-table-tablet">
        <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
          <Table aria-label="Компактная таблица начислений">
            <TableHeader className="bg-[var(--surface-sunken)]">
              <TableRow className="hover:bg-transparent">
                <TableHead className={cn(STICKY_SUNKEN, "min-w-[11rem]")}>Помещение и прибор</TableHead>
                <TableHead className="text-right">Расход</TableHead>
                <TableHead className="text-right">К начислению</TableHead>
                <TableHead className="text-right">Расчёт</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map(({ line, breakdown }) => {
                const expanded = Boolean(open[line.id])
                const component = componentLabel(line.component)
                const isIssue = line.status === "ISSUE"
                const singleSlice = breakdown.slices.length === 1 ? breakdown.slices[0] : null
                return (
                  <Fragment key={line.id}>
                    <TableRow className={cn(statusBar(line.status))}>
                      <TableCell className={cn(STICKY_CELL, "align-top whitespace-normal")}>
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-foreground">{premiseText(line)}</span>
                            <StatusCell status={line.status} label={line.statusLabel} />
                          </div>
                          <IdCell
                            href={`/admin/meters/${encodeURIComponent(line.meter.id)}`}
                            title={line.meter.resourceLabel}
                            prefix="№"
                            value={line.meter.serialNumber}
                            subtitle={component || null}
                          />
                        </div>
                      </TableCell>
                      <TableCell className={cn(NUM, "align-top")}>
                        {isIssue ? (
                          <ReadingCell value={null} />
                        ) : (
                          <ReadingCell value={line.consumption} unit={line.unit} coefficient={singleSlice?.coefficient} />
                        )}
                      </TableCell>
                      <TableCell className={cn(NUM, "align-top")}>
                        {isIssue ? (
                          <MoneyCell value={null} missingReason={issueTitle(line.issueCode, line.issueMessage)} showMissingBadge={false} />
                        ) : line.status === "OK" ? (
                          <MoneyCell
                            value={breakdown.total.gross}
                            emphasize
                            sublabel={breakdown.total.vat ? `НДС ${formatMoneyRu(breakdown.total.vat)}` : null}
                          />
                        ) : (
                          <MoneyCell value={line.amount} sublabel="не входит в итог" />
                        )}
                      </TableCell>
                      <TableCell className="align-top text-right">
                        {isIssue ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-11"
                            aria-expanded={expanded}
                            onClick={() => toggleLine(line.id)}
                          >
                            Причина
                            <ChevronDown className={cn("size-4 transition-transform", expanded && "rotate-180")} aria-hidden="true" />
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-11 gap-1.5"
                            aria-expanded={expanded}
                            onClick={() => toggleLine(line.id)}
                          >
                            Как посчитано
                            <ChevronDown className={cn("size-4 transition-transform", expanded && "rotate-180")} aria-hidden="true" />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                    {expanded ? (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={4} className="whitespace-normal bg-[var(--surface-sunken)]/45 p-3">
                          {isIssue ? (
                            <IssueBlock line={line} canSubmit={access.canSubmit} onReading={setReading} />
                          ) : (
                            <FormulaSegmentsPanel line={line} breakdown={breakdown} />
                          )}
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                )
              })}
            </TableBody>
            <TableFooter className="bg-[var(--surface-sunken)] border-t-2 border-border">
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={2} className={cn(STICKY_SUNKEN, "py-3 font-semibold")}>
                  Итого к начислению
                  {totalNet && totalVat ? (
                    <span className="block text-xs font-normal text-muted-foreground tabular-nums">
                      без НДС {totalNet} · НДС 22 %: {totalVat}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className={cn(NUM, "text-base")}>
                  <MoneyCell value={totals.gross} emphasize />
                </TableCell>
                <TableCell className="text-right">
                  {run.issuesCount > 0 ? <StatusBadge status="reading_missing" label={excludedBadgeText(run.issuesCount)} /> : null}
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      </div>

      {/* Режим 3 (<768px): карточки приборов с Collapsible и липкой итоговой полосой */}
      <StaggerList as="ul" className="space-y-3 md:hidden" data-testid="charge-cards-mobile">
        {visible.map(({ line, breakdown }) => {
          const expanded = Boolean(open[line.id])
          const changed = breakdown.tariffChanges.find((date) => date !== null)
          const component = componentLabel(line.component)
          const isIssue = line.status === "ISSUE"
          const singleSlice = breakdown.slices.length === 1 ? breakdown.slices[0] : null
          return (
            <li key={line.id} className={cn("space-y-3 rounded-xl border bg-card p-4 shadow-sm", statusBar(line.status))}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold text-foreground">{premiseText(line)}</p>
                  <IdCell
                    href={`/admin/meters/${encodeURIComponent(line.meter.id)}`}
                    title={line.meter.resourceLabel}
                    prefix="№"
                    value={line.meter.serialNumber}
                    subtitle={[component, breakdown.share ? `доля ${formatPercentRu(breakdown.share.percent)}` : null].filter(Boolean).join(" · ") || null}
                  />
                </div>
                <StatusCell status={line.status} label={line.statusLabel} />
              </div>

              {isIssue ? (
                <IssueBlock line={line} canSubmit={access.canSubmit} onReading={setReading} />
              ) : (
                <>
                  <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border/60 pt-3">
                    <div>
                      <p className="text-xs text-muted-foreground">Расход</p>
                      <ReadingCell
                        value={line.consumption}
                        unit={line.unit}
                        coefficient={singleSlice?.coefficient}
                        align="left"
                        emphasize
                        className="mt-0.5 text-base"
                      />
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-muted-foreground">{line.status === "OK" ? "Сумма с НДС" : "Не входит в итог"}</p>
                      <MoneyCell
                        value={line.status === "OK" ? breakdown.total.gross : line.amount}
                        emphasize
                        sublabel={breakdown.total.vat ? `НДС ${formatMoneyRu(breakdown.total.vat)}` : null}
                        className="mt-0.5 text-xl"
                      />
                    </div>
                  </div>
                  {changed ? <ChangeNote date={changed} /> : null}
                  {breakdown.slices.length > 0 ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="lg"
                        className="w-full justify-between"
                        aria-expanded={expanded}
                        aria-controls={`line-${line.id}`}
                        onClick={() => toggleLine(line.id)}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Calculator className="size-4" aria-hidden="true" />
                          {expanded ? "Скрыть расчёт" : "Как посчитано"}
                        </span>
                        <ChevronDown className={cn("transition-transform", expanded && "rotate-180")} aria-hidden="true" />
                      </Button>
                      <Collapsible open={expanded} id={`line-${line.id}`}>
                        <div className="pt-1">
                          <FormulaSegmentsPanel line={line} breakdown={breakdown} />
                        </div>
                      </Collapsible>
                    </>
                  ) : null}
                </>
              )}
            </li>
          )
        })}
      </StaggerList>

      {/* Липкая итоговая полоса на мобильных (<768px) */}
      <div
        className="sticky bottom-2 z-20 rounded-xl border-2 border-primary/25 bg-[var(--surface-sunken)]/95 px-4 py-3 shadow-md backdrop-blur-md md:hidden"
        data-testid="charge-sticky-total-mobile"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Итого к начислению</p>
            <p className="text-xl font-semibold tabular-nums text-foreground">{totalMoney}</p>
            {totalNet && totalVat ? (
              <p className="text-xs tabular-nums text-muted-foreground">
                без НДС {totalNet} · НДС {totalVat}
              </p>
            ) : null}
          </div>
          {run.issuesCount > 0 ? <StatusBadge status="reading_missing" label={excludedBadgeText(run.issuesCount)} /> : null}
        </div>
      </div>

      {visible.length === 0 ? (
        <Reveal className="rounded-xl border border-dashed p-6 text-center text-sm">
          <p className="font-medium">По этому условию строк нет</p>
          <p className="mt-1 text-muted-foreground">
            {issuesOnly ? "Пропусков расчёта нет: все строки посчитаны." : "В расчёте нет ни одной строки."}
          </p>
          {issuesOnly ? (
            <Button type="button" variant="outline" size="lg" className="mt-3" onClick={() => setIssuesOnly(false)}>
              Показать все строки
            </Button>
          ) : null}
        </Reveal>
      ) : null}

      {confirming ? (
        <ConfirmDialog
          run={run}
          onClose={() => setConfirming(false)}
          onSaved={async () => {
            setConfirming(false)
            setNotice({ text: "Расчёт подтверждён. Прежняя подтверждённая версия за этот месяц заменена." })
            await load()
          }}
        />
      ) : null}
      {reading ? (
        <ReadingDialog
          meter={{
            id: reading.line.meter.id,
            serialNumber: reading.line.meter.serialNumber,
            resourceLabel: reading.line.meter.resourceLabel,
            unit: reading.line.unit,
            place: reading.line.premise ? `помещение ${reading.line.premise.number}` : "",
          }}
          photoRequired={access.photoRequired}
          allowBoundary
          initialKind={reading.boundaryDate ? "BOUNDARY" : "REGULAR"}
          initialReadAt={reading.boundaryDate}
          onClose={() => setReading(null)}
          onSaved={(message) => {
            setReading(null)
            setNotice({ text: `${message} Подтвердите его на вкладке «Показания» и пересчитайте расчёт.`, link: true })
          }}
        />
      ) : null}
    </div>
  )
}

function ConfirmDialog({ run, onClose, onSaved }: { run: ChargeRun; onClose: () => void; onSaved: () => Promise<void> }) {
  const [acceptIssues, setAcceptIssues] = useState(false)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  async function submit() {
    setSaving(true)
    setError("")
    const result = await requestJson(`/api/charges/${encodeURIComponent(run.id)}`, {
      method: "PATCH",
      body: { action: "CONFIRM", ...(run.issuesCount > 0 ? { acceptIssues } : {}) },
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    await onSaved()
  }

  return (
    <MeterModal
      title="Подтверждение расчёта"
      subtitle={`${run.building.name}, ${run.periodLabel}, версия ${run.version}: ${formatMoneyRu(run.totalAmount) ?? "—"}`}
      error={error}
      saving={saving}
      submitLabel="Подтвердить"
      submitDisabled={run.issuesCount > 0 && !acceptIssues}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      {run.issuesCount > 0 ? (
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-5" checked={acceptIssues} onChange={(event) => setAcceptIssues(event.target.checked)} />
          Подтвердить, хотя {run.issuesCount} строк без начисления: причины сохранятся в расчёте, недостающее начислится после
          пересчёта
        </label>
      ) : (
        <p className="text-sm text-muted-foreground">Все строки рассчитаны. После подтверждения расчёт не меняется; правки — новой версией.</p>
      )}
    </MeterModal>
  )
}

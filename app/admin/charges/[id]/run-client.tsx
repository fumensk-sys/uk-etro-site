"use client"

import { ArrowRightLeft, ChevronDown, Download, TriangleAlert } from "lucide-react"
import Link from "next/link"
import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import { BillingTabs } from "@/components/meters/billing-tabs"
import {
  buildLineBreakdown,
  runTotals,
  type BreakdownSlice,
  type LineBreakdown,
  type TariffInfo,
} from "@/components/meters/charge-breakdown"
import { componentLabel, shortDate } from "@/components/meters/format"
import { formatAmount, formatPrice, formatQuantity, requestJson } from "@/components/meters/http"
import { issueAction, issueInfo, issueTitle } from "@/components/meters/issues"
import { MeterModal } from "@/components/meters/modal"
import { ReadingDialog } from "@/components/meters/reading-dialog"
import { ListSkeleton, LoadError, MetersHero } from "@/components/meters/summary-hero"
import { StatusPill, dateTimeRu, statusBar } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import { Collapsible, Reveal, StaggerList } from "@/components/ui/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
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

function sliceDates(slice: BreakdownSlice) {
  if (slice.from && slice.to) return `${shortDate(slice.from)} - ${shortDate(slice.to)}`
  if (slice.tariffFrom && slice.tariffTo) return `${shortDate(slice.tariffFrom)} - ${shortDate(slice.tariffTo)}`
  if (slice.tariffFrom) return `с ${shortDate(slice.tariffFrom)}`
  if (slice.tariffTo) return `до ${shortDate(slice.tariffTo)}`
  return `версия тарифа ${slice.tariffVersion}`
}

function formula(slice: BreakdownSlice, hasValues: boolean, unit: string) {
  if (hasValues && slice.current !== null && slice.previous !== null) {
    return `(${formatQuantity(slice.current)} − ${formatQuantity(slice.previous)}) × ${slice.coefficient ?? "1"} = ${formatQuantity(slice.consumption)} ${unit}`
  }
  if (slice.coefficient) return `${formatQuantity(slice.consumption)} ${unit} · коэффициент ${slice.coefficient}`
  return `${formatQuantity(slice.consumption)} ${unit}`
}

function rub(value: string | null) {
  // Пропуск расчёта — прочерк, а не 0,00: ноль в счёте означает настоящий нулевой расход
  return value === null ? "—" : formatAmount(value)
}

/** «1 строка», «2 строки», «5 строк» — без канцелярского «шт.» в итоге. */
function linesWord(count: number) {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} строка`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} строки`
  return `${count} строк`
}

const COMPONENT_ORDER: Record<string, number> = { "": 0, water: 1, wastewater: 2 }

/** Порядок строк: по помещению, ресурсу, прибору; составляющие воды - питьевая, затем водоотведение. */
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
    <div className="space-y-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm" role="note">
      <p className="text-xs font-semibold tracking-wide text-warning uppercase">Не рассчитано</p>
      <p className="flex items-start gap-2 font-medium text-warning">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{issueTitle(line.issueCode, line.issueMessage)}</span>
      </p>
      <p className="text-foreground/80">{issueInfo(line.issueCode).hint}</p>
      {line.issueMessage && line.issueMessage !== issueInfo(line.issueCode).title ? (
        <p className="text-xs text-muted-foreground">Сообщение расчёта: {line.issueMessage}</p>
      ) : null}
      <p className="text-foreground/80">Сумма не рассчитана и в итог не входит — ноль вместо неё не подставляется.</p>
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
  const total = formatAmount(run.totalAmount)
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
    <div className="space-y-6">
      <BillingTabs active="/admin/charges" showBilling />
      <Link href="/admin/charges" className="inline-flex min-h-11 items-center text-sm text-primary underline">
        ← К расчётам
      </Link>
      <MetersHero
        eyebrow="Расчёт начислений"
        title={
          <h1 className="text-2xl font-semibold sm:text-3xl">
            {run.building.name}, {run.periodLabel}
          </h1>
        }
        description={`Правила: ${TARIFF_SPLIT_LABELS[run.rules.tariffSplit]}; ${MISSING_PERIOD_LABELS[run.rules.missingPeriod]}.`}
        stats={[
          {
            label: "Итого к начислению",
            value: `${total} ₽`,
            hint: totals.net !== null && totals.vat !== null ? `без НДС ${formatAmount(totals.net)}, НДС ${formatAmount(totals.vat)}` : "с НДС",
          },
          {
            label: "Приборов с ошибками данных",
            value: issueMeters,
            hint: run.issuesCount > 0 ? `строк без начисления: ${run.issuesCount}` : "все строки рассчитаны",
          },
          { label: "Строк в расчёте", value: run.linesCount, hint: `версия ${run.version}` },
        ]}
      />

      <div className="sticky top-[4.5rem] z-30 rounded-xl border bg-background/90 px-3 py-2 shadow-sm backdrop-blur-md xl:top-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium tabular-nums">{run.periodLabel}</span>
            <span className="text-sm tabular-nums text-muted-foreground">версия {run.version}</span>
            <StatusPill status={run.status} label={run.statusLabel} />
            {changeText ? (
              <span className="hidden items-center gap-1.5 text-sm font-medium text-info sm:inline-flex">
                <ArrowRightLeft className="size-4" aria-hidden="true" />
                {changeText}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-lg font-semibold tabular-nums">{total} ₽</span>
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
          Только строки без начисления
        </label>
      ) : null}

      <div className="hidden xl:block">
        <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <Table aria-label="Расшифровка начислений по строкам расчёта">
            <TableHeader>
              <TableRow>
                <TableHead>Участок</TableHead>
                <TableHead className="text-right">(Текущее − предыдущее) × коэфф. = расход</TableHead>
                <TableHead className="text-right">Тариф без НДС</TableHead>
                <TableHead className="text-right">НДС</TableHead>
                <TableHead className="text-right">Тариф с НДС</TableHead>
                <TableHead className="text-right">Сумма без НДС</TableHead>
                <TableHead className="text-right">Сумма с НДС</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map(({ line, breakdown }) => (
                <Fragment key={line.id}>
                  <TableRow className={cn("bg-muted/40 hover:bg-muted/40", statusBar(line.status))}>
                    <TableCell colSpan={7} className="whitespace-normal">
                      <LineTitle line={line} breakdown={breakdown} />
                    </TableCell>
                  </TableRow>
                  {line.status === "ISSUE" ? (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={7} className="whitespace-normal">
                        <IssueBlock line={line} canSubmit={access.canSubmit} onReading={setReading} />
                      </TableCell>
                    </TableRow>
                  ) : (
                    <>
                      {breakdown.slices.map((slice, index) => (
                        <Fragment key={slice.key}>
                          {index > 0 && breakdown.tariffChanges[index - 1] !== null ? (
                            <TableRow className="hover:bg-transparent">
                              <TableCell colSpan={7} className="py-1.5">
                                <ChangeNote date={breakdown.tariffChanges[index - 1]} />
                              </TableCell>
                            </TableRow>
                          ) : null}
                          <TableRow>
                            <TableCell className="tabular-nums">
                              {sliceDates(slice)}
                              {breakdown.slices.length > 1 ? <span className="block text-xs text-muted-foreground">участок {index + 1}</span> : null}
                            </TableCell>
                            <TableCell className={NUM}>{formula(slice, breakdown.hasValues, line.unit)}</TableCell>
                            <TableCell className={NUM}>{formatPrice(slice.priceNet)}</TableCell>
                            <TableCell className={NUM}>{slice.vatRate !== null ? `${Number(slice.vatRate)}%` : "—"}</TableCell>
                            <TableCell className={NUM}>{formatPrice(slice.priceGross)}</TableCell>
                            <TableCell className={NUM}>{rub(slice.amountNet)}</TableCell>
                            <TableCell className={cn(NUM, "font-medium")}>{rub(slice.amountGross)}</TableCell>
                          </TableRow>
                        </Fragment>
                      ))}
                      {breakdown.slices.length === 0 ? (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={5} className="text-muted-foreground">
                            Расшифровка по тарифам не сохранена в расчёте
                          </TableCell>
                          <TableCell className={NUM}>—</TableCell>
                          <TableCell className={cn(NUM, "font-medium")}>{rub(line.amount)}</TableCell>
                        </TableRow>
                      ) : null}
                      {breakdown.share || breakdown.slices.length > 1 ? (
                        <TableRow className="bg-muted/20 hover:bg-muted/20">
                          <TableCell colSpan={2} className="whitespace-normal text-sm font-medium">
                            {breakdown.share
                              ? `Доля помещения ${line.premise?.number ?? ""}: ${Number(breakdown.share.percent)}% от ${formatQuantity(line.details.meterConsumption)} ${line.unit} - расход ${formatQuantity(line.consumption)} ${line.unit}`
                              : `Итого по строке: расход ${formatQuantity(line.consumption)} ${line.unit}`}
                          </TableCell>
                          <TableCell colSpan={3} />
                          <TableCell className={cn(NUM, "font-medium")}>{rub(breakdown.total.net)}</TableCell>
                          <TableCell className={cn(NUM, "font-semibold")}>{line.status === "OK" ? rub(breakdown.total.gross) : "не входит в итог"}</TableCell>
                        </TableRow>
                      ) : null}
                      {line.status === "UNASSIGNED" ? (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={7} className="text-sm text-muted-foreground">
                            Прибор здания: расход учтён, арендатору не начисляется и в итог не входит.
                          </TableCell>
                        </TableRow>
                      ) : null}
                      {breakdown.carriedOver.length > 0 ? (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={7} className="text-sm text-muted-foreground">
                            Включены периоды без показаний: {breakdown.carriedOver.join(", ")}.
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </>
                  )}
                </Fragment>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={5} className="text-base font-semibold">
                  Итого к начислению
                  {totals.vat !== null ? (
                    <span className="block text-xs font-normal text-muted-foreground tabular-nums">в том числе НДС {formatAmount(totals.vat)} ₽</span>
                  ) : null}
                </TableCell>
                <TableCell className={cn(NUM, "font-semibold")}>{rub(totals.net)}</TableCell>
                <TableCell className={cn(NUM, "text-base font-semibold")}>{formatAmount(totals.gross)}</TableCell>
              </TableRow>
              {run.issuesCount > 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={7} className="whitespace-normal border-t-0 pt-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <span className="font-medium text-warning">Не вошли в итог: {linesWord(run.issuesCount)}</span>
                      <span className="text-muted-foreground">— нет данных для расчёта, ноль вместо них не подставляется.</span>
                      <button
                        type="button"
                        className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4 hover:no-underline"
                        onClick={() => setIssuesOnly(true)}
                      >
                        Показать эти строки
                      </button>
                    </div>
                  </TableCell>
                </TableRow>
              ) : null}
            </TableFooter>
          </Table>
        </div>
      </div>

      <StaggerList as="ul" className="space-y-3 xl:hidden">
        {visible.map(({ line, breakdown }) => {
          const expanded = Boolean(open[line.id])
          const changed = breakdown.tariffChanges.find((date) => date !== null)
          return (
            <li key={line.id} className={cn("space-y-3 rounded-xl border bg-card p-4 shadow-sm", statusBar(line.status))}>
              <LineTitle line={line} breakdown={breakdown} />
              {line.status === "ISSUE" ? (
                <IssueBlock line={line} canSubmit={access.canSubmit} onReading={setReading} />
              ) : (
                <>
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <p className="text-sm text-muted-foreground">
                      Расход
                      <span className="block text-lg font-semibold tabular-nums text-foreground">
                        {formatQuantity(line.consumption)} {line.unit}
                      </span>
                    </p>
                    <p className="text-right text-sm text-muted-foreground">
                      {line.status === "OK" ? "Сумма с НДС" : "Не входит в итог"}
                      <span className="block text-2xl font-semibold tabular-nums text-foreground">{rub(line.status === "OK" ? breakdown.total.gross : line.amount)} ₽</span>
                    </p>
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
                        onClick={() => setOpen((state) => ({ ...state, [line.id]: !state[line.id] }))}
                      >
                        {expanded ? "Скрыть расшифровку" : "Показать расшифровку"}
                        <ChevronDown className={cn("transition-transform", expanded && "rotate-180")} aria-hidden="true" />
                      </Button>
                      <Collapsible open={expanded} id={`line-${line.id}`}>
                        <div className="space-y-3 pt-1">
                          {breakdown.slices.map((slice, index) => (
                            <Fragment key={slice.key}>
                              {index > 0 && breakdown.tariffChanges[index - 1] !== null ? <ChangeNote date={breakdown.tariffChanges[index - 1]} /> : null}
                              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-background p-3 text-sm">
                                <div className="col-span-2">
                                  <dt className="text-xs text-muted-foreground">
                                    {breakdown.slices.length > 1 ? `Участок ${index + 1}` : "Участок"}
                                  </dt>
                                  <dd className="font-medium tabular-nums">{sliceDates(slice)}</dd>
                                </div>
                                <div className="col-span-2">
                                  <dt className="text-xs text-muted-foreground">(Текущее − предыдущее) × коэфф. = расход</dt>
                                  <dd className="tabular-nums">{formula(slice, breakdown.hasValues, line.unit)}</dd>
                                </div>
                                <Money label="Тариф без НДС" value={formatPrice(slice.priceNet)} />
                                <Money label="НДС" value={slice.vatRate !== null ? `${Number(slice.vatRate)}%` : "-"} />
                                <Money label="Тариф с НДС" value={formatPrice(slice.priceGross)} />
                                <Money label="Сумма без НДС" value={rub(slice.amountNet)} />
                                <Money label="Сумма с НДС" value={rub(slice.amountGross)} strong />
                              </dl>
                            </Fragment>
                          ))}
                          {breakdown.share ? (
                            <p className="text-sm text-muted-foreground tabular-nums">
                              Доля помещения {line.premise?.number}: {Number(breakdown.share.percent)}% от {formatQuantity(line.details.meterConsumption)} {line.unit}.
                            </p>
                          ) : null}
                        </div>
                      </Collapsible>
                    </>
                  ) : null}
                  {line.status === "UNASSIGNED" ? (
                    <p className="text-sm text-muted-foreground">Прибор здания: расход учтён, арендатору не начисляется.</p>
                  ) : null}
                  {breakdown.carriedOver.length > 0 ? (
                    <p className="text-sm text-muted-foreground">Включены периоды без показаний: {breakdown.carriedOver.join(", ")}.</p>
                  ) : null}
                </>
              )}
            </li>
          )
        })}
        <li className="space-y-1 rounded-xl border-2 border-primary/30 bg-card p-4 shadow-sm">
          <p className="text-sm text-muted-foreground">Итого к начислению</p>
          <p className="text-3xl font-semibold tabular-nums">{total} ₽</p>
          {totals.net !== null && totals.vat !== null ? (
            <p className="text-sm tabular-nums text-muted-foreground">
              без НДС {formatAmount(totals.net)} ₽, НДС {formatAmount(totals.vat)} ₽
            </p>
          ) : null}
          {run.issuesCount > 0 ? (
            <p className="text-sm text-warning">
              Не вошли в итог: {linesWord(run.issuesCount)} — нет данных для расчёта.
            </p>
          ) : null}
        </li>
      </StaggerList>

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

function Money({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("tabular-nums", strong && "font-semibold")}>{value}</dd>
    </div>
  )
}

function LineTitle({ line, breakdown }: { line: ChargeLine; breakdown: LineBreakdown }) {
  const component = componentLabel(line.component)
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="min-w-0 font-medium">
        {premiseText(line)} ·{" "}
        <Link className="text-primary underline underline-offset-4 hover:no-underline" href={`/admin/meters/${encodeURIComponent(line.meter.id)}`}>
          {line.meter.resourceLabel}, № {line.meter.serialNumber}
        </Link>
        {component ? <span className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">{component}</span> : null}
        {breakdown.share ? <span className="ml-2 text-sm font-normal tabular-nums text-muted-foreground">доля {Number(breakdown.share.percent)}%</span> : null}
      </p>
      <StatusPill status={line.status} label={line.statusLabel} />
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
      subtitle={`${run.building.name}, ${run.periodLabel}, версия ${run.version}: ${formatAmount(run.totalAmount)} ₽`}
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
        <p className="text-sm text-muted-foreground">Все строки рассчитаны. После подтверждения расчёт не меняется; правки - новой версией.</p>
      )}
    </MeterModal>
  )
}

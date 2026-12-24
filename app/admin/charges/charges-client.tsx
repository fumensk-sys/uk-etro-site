"use client"

import { Calculator, FileSpreadsheet } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useMemo, useState } from "react"
import { IdCell, MoneyCell, PeriodCell, StatusCell } from "@/components/billing/cells"
import { BillingTabs } from "@/components/meters/billing-tabs"
import { requestJson } from "@/components/meters/http"
import { MeterModal, selectClass } from "@/components/meters/modal"
import { defaultReadingPeriod } from "@/components/meters/reading-dialog"
import { ListSkeleton, LoadError, MetersHero } from "@/components/meters/summary-hero"
import { dateTimeRu, statusBar } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { InteractiveCard, StaggerList } from "@/components/ui/motion"
import { StatusBadge } from "@/components/ui/status-badge"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import type { BillingRules } from "@/lib/billing/calc"
import { Rational } from "@/lib/billing/decimal"
import { NBSP, formatMoneyRu } from "@/lib/billing/format-cells"
import type { MeterScreenAccess } from "@/lib/billing/page-access"
import { CUSTOMER_TIME_ZONE, todayIn } from "@/lib/billing/period"
import { cn } from "@/lib/utils"
import type { MeterOptions } from "../meters/meters-client"
import { MISSING_PERIOD_LABELS, TARIFF_SPLIT_LABELS, type ChargeRun } from "./types"

type Page<T> = { items: T[]; total: number; page: number; pageSize: number }

const STICKY_CELL = "sticky left-0 z-10 bg-card shadow-[2px_0_6px_-2px_rgb(52_44_30_/_0.08)]"
const STICKY_SUNKEN = "sticky left-0 z-10 bg-[var(--surface-sunken)] shadow-[2px_0_6px_-2px_rgb(52_44_30_/_0.1)]"

export function ChargesClient({ access }: { access: MeterScreenAccess }) {
  const [options, setOptions] = useState<MeterOptions | null>(null)
  const [buildingId, setBuildingId] = useState("")
  const [period, setPeriod] = useState("")
  const [page, setPage] = useState<Page<ChargeRun> | null>(null)
  const [error, setError] = useState("")
  const [creating, setCreating] = useState(false)

  const load = useCallback(
    async (pageNumber = 1) => {
      const params = new URLSearchParams({ page: String(pageNumber), pageSize: "50" })
      if (buildingId) params.set("buildingId", buildingId)
      if (period) params.set("period", period)
      const result = await requestJson<Page<ChargeRun>>(`/api/charges?${params}`)
      if (!result.ok) {
        setError(result.error)
        return
      }
      setError("")
      setPage((current) =>
        pageNumber > 1 && current ? { ...result.data, items: [...current.items, ...result.data.items] } : result.data,
      )
    },
    [buildingId, period],
  )

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- список загружается при смене фильтров
    void load()
  }, [load])

  useEffect(() => {
    let cancelled = false
    void requestJson<MeterOptions>("/api/meters/options").then((result) => {
      if (!cancelled && result.ok) setOptions(result.data)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const latest = page?.items[0]

  // Точная сумма по активным (не заменённым) расчётам на текущей странице — без float.
  const activeTotal = useMemo(() => {
    if (!page || page.items.length === 0) return null
    const active = page.items.filter((run) => run.status !== "SUPERSEDED")
    if (active.length === 0) return null
    const sum = active.reduce((acc, run) => {
      const parsed = Rational.tryParse(run.totalAmount)
      return parsed ? acc.add(parsed) : acc
    }, Rational.ZERO)
    return sum.toFixed(2)
  }, [page])

  const totalIssues = useMemo(() => {
    if (!page) return 0
    return page.items.filter((run) => run.status !== "SUPERSEDED").reduce((sum, run) => sum + run.issuesCount, 0)
  }, [page])

  return (
    <div className="space-y-6">
      <BillingTabs active="/admin/charges" showBilling />
      <MetersHero
        eyebrow="Расчёт по зданию за месяц"
        title={<h1 className="font-display text-2xl leading-[1.15] tracking-tight sm:text-[1.75rem]">Начисления</h1>}
        description="Расход по подтверждённым показаниям, тарифы с НДС и доли общих приборов. Пересчёт создаёт новую версию, подтверждённая версия заменяет прежнюю, история сохраняется."
        loading={page === null && !error}
        stats={[
          {
            label: "К начислению, последний расчёт",
            value: latest ? formatMoneyRu(latest.totalAmount) ?? "—" : "—",
            hint: latest ? `${latest.building.name}, ${latest.periodLabel}, версия ${latest.version}` : "расчётов ещё нет",
          },
          {
            label: "Строк без начисления",
            value: latest ? latest.issuesCount : "—",
            hint: latest && latest.issuesCount > 0 ? "нужно внести или проверить данные" : latest ? "данных хватает" : undefined,
          },
          { label: "Расчётов в списке", value: page?.total ?? "—" },
        ]}
      />

      <div className="space-y-3 rounded-xl border bg-background/90 p-3 shadow-sm backdrop-blur-md xl:sticky xl:top-4 xl:z-20">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="charges-building">Здание</Label>
            <select id="charges-building" className={selectClass} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
              <option value="">Все здания</option>
              {options?.buildings.map((building) => (
                <option key={building.id} value={building.id}>
                  {building.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="charges-period">Период</Label>
            <Input id="charges-period" type="month" className="h-11 w-full min-w-0 tabular-nums" value={period} onChange={(event) => setPeriod(event.target.value)} />
          </div>
        </div>
        {access.canManageBilling ? (
          <Button type="button" size="lg" disabled={!options} onClick={() => setCreating(true)}>
            <Calculator aria-hidden="true" />
            Рассчитать начисления
          </Button>
        ) : null}
      </div>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {!page && !error ? <ListSkeleton /> : null}

      {page && page.items.length > 0 ? (
        <>
          {/* Режим 1 (≥1024px): Stripe-таблица расчётов с tfoot на surface-sunken */}
          <div className="hidden lg:block">
            <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
              <Table aria-label="Список расчётов начислений">
                <TableHeader className="bg-[var(--surface-sunken)]">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Здание и версия</TableHead>
                    <TableHead>Период</TableHead>
                    <TableHead>Статус</TableHead>
                    <TableHead className="text-right">Строк / пропуски</TableHead>
                    <TableHead className="text-right">К начислению</TableHead>
                    <TableHead>Рассчитал / подтвердил</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.items.map((run) => (
                    <TableRow key={run.id} className={cn(statusBar(run.status), run.status === "SUPERSEDED" && "opacity-75")}>
                      <TableCell className="align-top whitespace-normal">
                        <IdCell
                          href={`/admin/charges/${encodeURIComponent(run.id)}`}
                          title={run.building.name}
                          prefix="Версия"
                          value={String(run.version)}
                        />
                      </TableCell>
                      <TableCell className="align-top">
                        <PeriodCell label={run.periodLabel} />
                      </TableCell>
                      <TableCell className="align-top">
                        <StatusCell status={run.status} label={run.statusLabel} />
                      </TableCell>
                      <TableCell className="align-top text-right tabular-nums">
                        <div className="inline-flex flex-col items-end gap-1">
                          <span className="text-sm font-medium">{run.linesCount} стр.</span>
                          {run.issuesCount > 0 ? (
                            <StatusBadge status="reading_missing" label={`Не вошли в итог: ${run.issuesCount} стр.`} />
                          ) : (
                            <span className="text-xs text-muted-foreground">все рассчитаны</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="align-top text-right">
                        <MoneyCell value={run.totalAmount} emphasize />
                      </TableCell>
                      <TableCell className="align-top whitespace-normal text-xs text-muted-foreground">
                        <span className="block">
                          {run.createdBy.name ?? "—"} · <span className="tabular-nums">{dateTimeRu(run.createdAt)}</span>
                        </span>
                        {run.confirmedBy ? (
                          <span className="block text-foreground/80">
                            Подтвердил: {run.confirmedBy.name ?? "—"} · <span className="tabular-nums">{dateTimeRu(run.confirmedAt)}</span>
                          </span>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter className="bg-[var(--surface-sunken)] border-t-2 border-border">
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={4} className="py-3 text-sm font-semibold">
                      Сумма по действующим расчётам в списке
                      {totalIssues > 0 ? (
                        <span className="ml-2 inline-flex align-middle">
                          <StatusBadge status="reading_missing" label={`Не вошли в итог: ${totalIssues} стр.`} />
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="py-3 text-right">
                      <MoneyCell value={activeTotal} emphasize showMissingBadge={false} />
                    </TableCell>
                    <TableCell className="py-3 text-xs text-muted-foreground tabular-nums">
                      Заменённые версии в сумму не входят
                    </TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
          </div>

          {/* Режим 2 (768–1023px): компактная таблица со sticky первой колонкой */}
          <div className="hidden md:block lg:hidden">
            <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
              <Table aria-label="Компактный список расчётов">
                <TableHeader className="bg-[var(--surface-sunken)]">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className={cn(STICKY_SUNKEN, "min-w-[12rem]")}>Здание и период</TableHead>
                    <TableHead>Статус</TableHead>
                    <TableHead className="text-right">К начислению</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.items.map((run) => (
                    <TableRow key={run.id} className={cn(statusBar(run.status), run.status === "SUPERSEDED" && "opacity-75")}>
                      <TableCell className={cn(STICKY_CELL, "align-top whitespace-normal")}>
                        <IdCell
                          href={`/admin/charges/${encodeURIComponent(run.id)}`}
                          title={`${run.building.name}, ${run.periodLabel}`}
                          prefix="Версия"
                          value={String(run.version)}
                          subtitle={`Строк: ${run.linesCount}`}
                        />
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex flex-col gap-1">
                          <StatusCell status={run.status} label={run.statusLabel} />
                          {run.issuesCount > 0 ? (
                            <StatusBadge status="reading_missing" label={`без начисления: ${run.issuesCount}`} />
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="align-top text-right">
                        <MoneyCell value={run.totalAmount} emphasize />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Режим 3 (<768px): карточки */}
          <StaggerList as="ul" className="grid grid-cols-1 gap-3 md:hidden">
            {page.items.map((run) => (
              <li key={run.id}>
                <InteractiveCard asChild>
                  <Link
                    href={`/admin/charges/${encodeURIComponent(run.id)}`}
                    className={cn("block rounded-xl border bg-card p-4 shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", statusBar(run.status))}
                  >
                    <span className="flex flex-wrap items-start justify-between gap-3">
                      <span className="min-w-0 space-y-1">
                        <span className="block text-base font-medium text-primary">
                          {run.building.name}, {run.periodLabel}
                        </span>
                        <span className="block font-mono text-xs text-muted-foreground tabular-nums">Версия {run.version}</span>
                        <span className="block text-2xl font-semibold tabular-nums">{formatMoneyRu(run.totalAmount) ?? "—"}</span>
                      </span>
                      <StatusCell status={run.status} label={run.statusLabel} />
                    </span>
                    <span className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <span className="tabular-nums">Строк: {run.linesCount}</span>
                      {run.issuesCount > 0 ? (
                        <StatusBadge status="reading_missing" label={`Не вошли в итог: ${run.issuesCount} стр.`} />
                      ) : (
                        <span className="text-muted-foreground">все строки рассчитаны</span>
                      )}
                    </span>
                    <span className="mt-2 block text-sm text-muted-foreground">
                      Рассчитал {run.createdBy.name ?? "—"} <span className="tabular-nums">{dateTimeRu(run.createdAt)}</span>
                      {run.confirmedBy ? (
                        <>
                          {" "}· подтвердил {run.confirmedBy.name ?? "—"} <span className="tabular-nums">{dateTimeRu(run.confirmedAt)}</span>
                        </>
                      ) : null}
                    </span>
                  </Link>
                </InteractiveCard>
              </li>
            ))}
          </StaggerList>
        </>
      ) : null}

      {page && page.items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileSpreadsheet aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>Расчётов пока нет</EmptyTitle>
            <EmptyDescription>
              {access.canManageBilling
                ? "Выберите здание и месяц, после подтверждения показаний рассчитайте начисления."
                : "Расчёты создаёт администратор."}
            </EmptyDescription>
          </EmptyHeader>
          {access.canManageBilling ? (
            <Button type="button" size="lg" disabled={!options} onClick={() => setCreating(true)}>
              Рассчитать начисления
            </Button>
          ) : null}
        </Empty>
      ) : null}
      {page && page.items.length < page.total ? (
        <Button type="button" variant="outline" size="lg" onClick={() => void load(page.page + 1)}>
          Показать ещё
        </Button>
      ) : null}

      {creating && options ? <CreateRunDialog options={options} initialBuildingId={buildingId} onClose={() => setCreating(false)} /> : null}
    </div>
  )
}

function CreateRunDialog({ options, initialBuildingId, onClose }: { options: MeterOptions; initialBuildingId: string; onClose: () => void }) {
  const router = useRouter()
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())
  const [buildingId, setBuildingId] = useState(initialBuildingId || options.buildings[0]?.id || "")
  const [period, setPeriod] = useState(defaultReadingPeriod(today))
  const [tariffSplit, setTariffSplit] = useState<BillingRules["tariffSplit"]>("BOUNDARY_ONLY")
  const [missingPeriod, setMissingPeriod] = useState<BillingRules["missingPeriod"]>("CARRY_OVER")
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  async function submit() {
    setSaving(true)
    setError("")
    const result = await requestJson<{ run: ChargeRun }>("/api/charges", {
      method: "POST",
      body: { period, buildingId, rules: { tariffSplit, missingPeriod }, ...(note.trim() ? { note: note.trim() } : {}) },
    })
    if (!result.ok) {
      setSaving(false)
      setError(result.error)
      return
    }
    router.push(`/admin/charges/${encodeURIComponent(result.data.run.id)}`)
  }

  return (
    <MeterModal title="Расчёт начислений" error={error} saving={saving} submitLabel="Рассчитать" onClose={onClose} onSubmit={() => void submit()}>
      <div className="space-y-1.5">
        <Label htmlFor="run-building">Здание</Label>
        <select id="run-building" className={selectClass} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
          {options.buildings.map((building) => (
            <option key={building.id} value={building.id}>
              {building.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="run-period">Период</Label>
        <Input id="run-period" type="month" required className="h-11 w-full min-w-0 tabular-nums" value={period} onChange={(event) => setPeriod(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="run-split">Смена тарифа внутри месяца</Label>
        <select
          id="run-split"
          className={selectClass}
          value={tariffSplit}
          onChange={(event) => setTariffSplit(event.target.value as BillingRules["tariffSplit"])}
        >
          {(Object.keys(TARIFF_SPLIT_LABELS) as Array<BillingRules["tariffSplit"]>).map((value) => (
            <option key={value} value={value}>
              {TARIFF_SPLIT_LABELS[value]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="run-missing">Пропуск показаний</Label>
        <select
          id="run-missing"
          className={selectClass}
          value={missingPeriod}
          onChange={(event) => setMissingPeriod(event.target.value as BillingRules["missingPeriod"])}
        >
          {(Object.keys(MISSING_PERIOD_LABELS) as Array<BillingRules["missingPeriod"]>).map((value) => (
            <option key={value} value={value}>
              {MISSING_PERIOD_LABELS[value]}
            </option>
          ))}
        </select>
      </div>
      <p className="text-xs text-muted-foreground">
        Пропуск не равен нулю: строка без данных не получает 0,00{NBSP}₽ — причина сохраняется в расчёте и видна в списке строк.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="run-note">Комментарий</Label>
        <Textarea id="run-note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground">
        Правила расчёта по умолчанию действуют до утверждения Заказчиком. Повторный расчёт за тот же месяц создаёт новую
        версию.
      </p>
    </MeterModal>
  )
}

"use client"

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { BillingTabs } from "@/components/meters/billing-tabs"
import { formatAmount, formatQuantity, requestJson } from "@/components/meters/http"
import { MeterModal } from "@/components/meters/modal"
import { StatusPill, dateRu, dateTimeRu } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import type { PointRef } from "@/lib/billing/calc"
import type { MeterScreenAccess } from "@/lib/billing/page-access"
import { formatPeriodRu } from "@/lib/billing/period"
import { MISSING_PERIOD_LABELS, TARIFF_SPLIT_LABELS, type ChargeLine, type ChargeRun } from "../types"

function point(value: PointRef | undefined) {
  if (!value) return "—"
  if (value.type === "INSTALLATION") return `${formatQuantity(value.value)} (установка ${dateRu(value.date)})`
  if (value.type === "EVENT") return `${formatQuantity(value.initialValue)} (после замены ${dateRu(value.date)})`
  return `${formatQuantity(value.value)} (${dateRu(value.date)})`
}

const linkClass = "inline-flex h-10 items-center justify-center rounded-md border border-border px-4 text-sm hover:bg-muted"

export function RunClient({ access, runId }: { access: MeterScreenAccess; runId: string }) {
  const [run, setRun] = useState<ChargeRun | null>(null)
  const [lines, setLines] = useState<ChargeLine[]>([])
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [issuesOnly, setIssuesOnly] = useState(false)

  const base = `/api/charges/${encodeURIComponent(runId)}`

  const load = useCallback(async () => {
    const result = await requestJson<{ run: ChargeRun; lines: ChargeLine[] }>(base)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError("")
    setRun(result.data.run)
    setLines(result.data.lines)
  }, [base])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- расчёт загружается при открытии
    void load()
  }, [load])

  if (error && !run) {
    return (
      <div className="space-y-3">
        <Link href="/admin/charges" className="text-sm text-primary underline">
          ← К расчётам
        </Link>
        <p className="text-sm text-destructive">{error}</p>
      </div>
    )
  }
  if (!run) return <p className="text-sm text-muted-foreground">Загрузка…</p>

  const visible = issuesOnly ? lines.filter((line) => line.status === "ISSUE") : lines

  return (
    <div className="space-y-6">
      <BillingTabs active="/admin/charges" showBilling />
      <div className="space-y-2">
        <Link href="/admin/charges" className="text-sm text-primary underline">
          ← К расчётам
        </Link>
        <h1 className="text-2xl font-semibold">
          {run.building.name}, {run.periodLabel}
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Версия {run.version}</span>
          <StatusPill status={run.status} label={run.statusLabel} />
        </div>
        <p className="text-sm">
          Итого <span className="text-lg font-semibold">{formatAmount(run.totalAmount)} ₽</span> · строк {run.linesCount}
          {run.issuesCount > 0 ? <span className="text-destructive"> · без начисления {run.issuesCount}</span> : null}
        </p>
        <p className="text-sm text-muted-foreground">
          Правила: {TARIFF_SPLIT_LABELS[run.rules.tariffSplit]}; {MISSING_PERIOD_LABELS[run.rules.missingPeriod]}.
        </p>
        <p className="text-sm text-muted-foreground">
          Рассчитал {run.createdBy.name ?? "—"} {dateTimeRu(run.createdAt)}
          {run.confirmedBy ? ` · подтвердил ${run.confirmedBy.name ?? "—"} ${dateTimeRu(run.confirmedAt)}` : ""}
          {run.note ? ` · ${run.note}` : ""}
        </p>
      </div>

      {notice ? (
        <p className="text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {access.canManageBilling && run.status === "DRAFT" ? (
          <Button type="button" onClick={() => setConfirming(true)}>
            Подтвердить расчёт
          </Button>
        ) : null}
        <a className={linkClass} href={`${base}/export?format=xlsx`}>
          Скачать XLSX
        </a>
        <a className={linkClass} href={`${base}/export?format=csv`}>
          Скачать CSV
        </a>
      </div>

      {run.issuesCount > 0 ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={issuesOnly} onChange={(event) => setIssuesOnly(event.target.checked)} />
          Только строки без начисления
        </label>
      ) : null}

      <ul className="space-y-3">
        {visible.map((line) => (
          <li key={line.id} className="rounded-xl border border-border px-4 py-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="font-medium">
                  {line.premise ? `Помещение ${line.premise.number}` : "Без помещения"} ·{" "}
                  <Link className="text-primary underline-offset-4 hover:underline" href={`/admin/meters/${encodeURIComponent(line.meter.id)}`}>
                    {line.meter.resourceLabel}, № {line.meter.serialNumber}
                  </Link>
                </p>
                {line.status === "ISSUE" ? (
                  <p className="text-destructive">{line.issueMessage}</p>
                ) : (
                  <>
                    <p>
                      Начало {point(line.details.opening)} → конец {point(line.details.closing)}
                    </p>
                    <p>
                      Расход {formatQuantity(line.consumption)} {line.unit}
                      {line.sharePercent ? ` (доля ${line.sharePercent}% от ${formatQuantity(line.details.meterConsumption)})` : ""}
                      {line.amount !== null ? (
                        <>
                          {" "}
                          · <span className="font-medium">{formatAmount(line.amount)} ₽</span>
                        </>
                      ) : null}
                    </p>
                    {line.details.tariffs?.length ? (
                      <p className="text-muted-foreground">
                        Тарифы:{" "}
                        {line.details.tariffs
                          .map(
                            (tariff) =>
                              `${formatQuantity(tariff.consumption)} × ${formatAmount(tariff.price)} ₽ (версия ${tariff.tariffVersion}${
                                line.details.splitByDays ? `, ${tariff.days} дн.` : ""
                              }) = ${formatAmount(tariff.amount)} ₽`,
                          )
                          .join("; ")}
                      </p>
                    ) : null}
                    {line.details.carriedOverPeriods?.length ? (
                      <p className="text-muted-foreground">
                        Включены периоды без показаний: {line.details.carriedOverPeriods.map(formatPeriodRu).join(", ")}
                      </p>
                    ) : null}
                    {line.status === "UNASSIGNED" ? (
                      <p className="text-muted-foreground">Прибор здания: расход учтён, арендатору не начисляется.</p>
                    ) : null}
                  </>
                )}
              </div>
              <StatusPill status={line.status} label={line.statusLabel} />
            </div>
          </li>
        ))}
      </ul>

      {confirming ? (
        <ConfirmDialog
          run={run}
          onClose={() => setConfirming(false)}
          onSaved={async () => {
            setConfirming(false)
            setNotice("Расчёт подтверждён. Прежняя подтверждённая версия за этот месяц заменена.")
            await load()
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
      subtitle={`${run.building.name}, ${run.periodLabel}, версия ${run.version}: ${formatAmount(run.totalAmount)} ₽`}
      error={error}
      saving={saving}
      submitLabel="Подтвердить"
      submitDisabled={run.issuesCount > 0 && !acceptIssues}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      {run.issuesCount > 0 ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={acceptIssues} onChange={(event) => setAcceptIssues(event.target.checked)} />
          Подтвердить, хотя {run.issuesCount} строк без начисления: причины сохранятся в расчёте, недостающее начислится после
          пересчёта
        </label>
      ) : (
        <p className="text-sm text-muted-foreground">Все строки рассчитаны. После подтверждения расчёт не меняется; правки — новой версией.</p>
      )}
    </MeterModal>
  )
}

"use client"

import Link from "next/link"
import { CalendarRange, CheckCircle2, CircleAlert, CircleDashed, Clock, FileEdit, History, RotateCcw, Split } from "lucide-react"
import { StatusBadge, type StatusKey, type StatusTone } from "@/components/ui/status-badge"
import {
  NBSP,
  formatCoefficientRu,
  formatMoneyRu,
  formatPeriodLabelRu,
  formatReadingRu,
  isNonUnitCoefficient,
} from "@/lib/billing/format-cells"
import { cn } from "@/lib/utils"

/* ───────────── Денежная ячейка (пропуск ≠ 0,00 ₽) ───────────── */

export type MoneyCellProps = {
  value: string | null | undefined
  /** Добавлять ли символ «₽» через неразрывный пробел (по умолчанию true). */
  currency?: boolean
  decimals?: number
  /** Причина пропуска расчёта: при отсутствии суммы выводится «—» и бейдж причины, но не 0,00 ₽. */
  missingReason?: string | null
  /** Показывать ли компактный бейдж статуса пропуска рядом с «—». */
  showMissingBadge?: boolean
  /** Дополнительная строка под суммой (например «без НДС …» или «в т.ч. НДС 22 %»). */
  sublabel?: string | null
  emphasize?: boolean
  align?: "right" | "left"
  className?: string
}

export function MoneyCell({
  value,
  currency = true,
  decimals = 2,
  missingReason,
  showMissingBadge = true,
  sublabel,
  emphasize = false,
  align = "right",
  className,
}: MoneyCellProps) {
  const formatted = formatMoneyRu(value, { currency, decimals })
  const alignClass = align === "right" ? "items-end text-right" : "items-start text-left"

  if (formatted === null) {
    return (
      <div className={cn("inline-flex flex-col gap-1", alignClass, className)}>
        <span
          className="font-medium text-muted-foreground tabular-nums"
          aria-label={missingReason ? `Не рассчитано: ${missingReason}` : "Не рассчитано"}
        >
          —
        </span>
        {showMissingBadge && missingReason ? (
          <StatusBadge
            status="reading_missing"
            label={missingReason}
            className="max-w-[16rem] rounded-lg whitespace-normal text-left leading-snug"
          />
        ) : null}
      </div>
    )
  }

  return (
    <div className={cn("inline-flex flex-col gap-0.5", alignClass, className)}>
      <span
        className={cn(
          "whitespace-nowrap tabular-nums",
          emphasize ? "font-semibold text-foreground" : "font-medium text-foreground",
        )}
      >
        {formatted}
      </span>
      {sublabel ? (
        <span className="whitespace-nowrap text-sm text-muted-foreground tabular-nums">{sublabel}</span>
      ) : null}
    </div>
  )
}

/* ───────────── Ячейка показания / расхода ───────────── */

export type ReadingCellProps = {
  value: string | null | undefined
  unit?: string | null
  maxFractionDigits?: number
  minFractionDigits?: number
  /** Коэффициент трансформации (если отличен от 1 — выводится тонкой пометкой ×K). */
  coefficient?: string | null
  /** Подпись под числом (например дата снятия или период). */
  hint?: string | null
  /** Причина отсутствия показания/расхода. */
  missingReason?: string | null
  emphasize?: boolean
  align?: "right" | "left"
  className?: string
}

export function ReadingCell({
  value,
  unit,
  maxFractionDigits = 4,
  minFractionDigits = 0,
  coefficient,
  hint,
  missingReason,
  emphasize = false,
  align = "right",
  className,
}: ReadingCellProps) {
  const formatted = formatReadingRu(value, { maxFractionDigits, minFractionDigits })
  const coeffText = isNonUnitCoefficient(coefficient) ? formatCoefficientRu(coefficient) : null
  const alignClass = align === "right" ? "items-end text-right" : "items-start text-left"

  if (formatted === null) {
    return (
      <div className={cn("inline-flex flex-col gap-1", alignClass, className)}>
        <span
          className="text-muted-foreground tabular-nums"
          aria-label={missingReason ? `Нет данных: ${missingReason}` : "Нет данных"}
        >
          —
        </span>
        {missingReason ? (
          <StatusBadge
            status="reading_missing"
            label={missingReason}
            className="max-w-[15rem] whitespace-normal text-left leading-snug"
          />
        ) : null}
      </div>
    )
  }

  return (
    <div className={cn("inline-flex flex-col gap-0.5", alignClass, className)}>
      <span className={cn("whitespace-nowrap tabular-nums", emphasize ? "font-semibold text-foreground" : "font-medium text-foreground")}>
        {formatted}
        {unit ? <span className="font-normal text-muted-foreground">{NBSP}{unit}</span> : null}
      </span>
      {(coeffText || hint) ? (
        <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground tabular-nums">
          {coeffText ? <span className="font-mono text-brass">×{coeffText}</span> : null}
          {hint ? <span>{hint}</span> : null}
        </span>
      ) : null}
    </div>
  )
}

/* ───────────── Ячейка расчётного периода ───────────── */

export type PeriodCellProps = {
  /** Период формата YYYY-MM. */
  period?: string | null
  /** Готовая подпись периода (если сервер уже прислал periodLabel). */
  label?: string | null
  /** Диапазон дат цикла (например «26.09 – 25.10»). */
  range?: string | null
  /** Дополнительная строка (например «календарный месяц» или «с 22 числа»). */
  hint?: string | null
  /** Отметка смены тарифа внутри расчётного периода. */
  tariffChanged?: boolean
  className?: string
}

export function PeriodCell({ period, label, range, hint, tariffChanged = false, className }: PeriodCellProps) {
  const mainLabel = label?.trim() || (period ? formatPeriodLabelRu(period) : null)
  return (
    <div className={cn("inline-flex flex-col gap-1 text-left", className)}>
      {mainLabel ? (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-medium text-foreground tabular-nums">
          <CalendarRange className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {mainLabel}
        </span>
      ) : null}
      {range ? (
        <span className={cn("whitespace-nowrap text-sm tabular-nums", mainLabel ? "text-muted-foreground" : "font-medium text-foreground")}>
          {range}
        </span>
      ) : null}
      {hint ? <span className="text-sm text-muted-foreground tabular-nums">{hint}</span> : null}
      {tariffChanged ? (
        <StatusBadge status="tariff_split" label="Смена тарифа" className="w-fit" />
      ) : null}
    </div>
  )
}

/* ───────────── Ячейка статуса биллинга (10 тонов без жёлтого) ───────────── */

type BillingStatusConfig = {
  status?: StatusKey
  tone?: StatusTone
  defaultLabel: string
  icon?: typeof CheckCircle2
  variant?: "solid" | "outline" | "dashed"
}

const BILLING_STATUS_MAP: Record<string, BillingStatusConfig> = {
  DRAFT: { status: "charge_draft", defaultLabel: "Черновик", icon: FileEdit },
  CONFIRMED: { tone: "success", defaultLabel: "Подтверждено", icon: CheckCircle2 },
  SUPERSEDED: { status: "charge_superseded", defaultLabel: "Заменён", icon: History },
  SUBMITTED: { status: "reading_submitted", defaultLabel: "На проверке", icon: Clock },
  RETURNED: { status: "reading_returned", defaultLabel: "Возвращено", icon: RotateCcw },
  OK: { tone: "success", defaultLabel: "Рассчитано", icon: CheckCircle2 },
  ISSUE: { status: "reading_missing", defaultLabel: "Не рассчитано", icon: CircleDashed, variant: "dashed" },
  MISSING: { status: "reading_missing", defaultLabel: "Нет показания", icon: CircleAlert, variant: "dashed" },
  ARCHIVED: { status: "contract_archived", defaultLabel: "Выведен из учёта" },
  TARIFF_SPLIT: { status: "tariff_split", defaultLabel: "Смена тарифа", icon: Split, variant: "outline" },
}

export function StatusCell({
  status,
  label,
  className,
}: {
  status: string
  label?: string | null
  className?: string
}) {
  const key = status.trim().toUpperCase()
  const config = BILLING_STATUS_MAP[key]
  return (
    <StatusBadge
      status={config?.status}
      tone={config?.tone ?? (config?.status ? undefined : "neutral")}
      icon={config?.icon}
      variant={config?.variant}
      label={label?.trim() || config?.defaultLabel || "Не указано"}
      className={cn("w-fit", className)}
    />
  )
}

/* ───────────── Ячейка идентификатора (номер прибора / помещения / версии) ───────────── */

export type IdCellProps = {
  value: string
  /** Префикс перед кодом, например «№» или «Пом.» или «v». */
  prefix?: string
  /** Заголовок перед номером (например «Электроэнергия»). */
  title?: string | null
  /** Подстрока под идентификатором (например адрес / здание / арендатор). */
  subtitle?: string | null
  href?: string
  className?: string
}

export function IdCell({ value, prefix, title, subtitle, href, className }: IdCellProps) {
  const renderedCode = (
    <>
      {prefix ? <span className="font-sans">{prefix}{NBSP}</span> : null}
      <span className="font-mono tabular-nums">{value}</span>
    </>
  )
  const code = (
    <span className="text-sm font-medium tracking-tight text-muted-foreground">
      {renderedCode}
    </span>
  )

  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5 text-left", className)}>
      {href ? (
        <Link
          href={href}
          className="group inline-flex min-w-0 flex-col rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {title ? (
            <span className="truncate text-sm font-medium text-primary underline-offset-4 group-hover:underline">
              {title}
            </span>
          ) : null}
          <span className={cn("truncate text-sm", title ? "text-muted-foreground" : "font-medium text-primary underline-offset-4 group-hover:underline")}>
            {renderedCode}
          </span>
        </Link>
      ) : (
        <>
          {title ? <span className="truncate text-sm font-medium text-foreground">{title}</span> : null}
          {code}
        </>
      )}
      {subtitle ? <span className="truncate text-sm text-muted-foreground">{subtitle}</span> : null}
    </div>
  )
}

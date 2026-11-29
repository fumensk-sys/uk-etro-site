import type { BillingRules, MeterChargeSuccess } from "@/lib/billing/calc"

/** Ответы API расчётов начислений (lib/billing/charges-service.ts) для экранов. */

export type ChargeRun = {
  id: string
  period: string
  periodLabel: string
  building: { id: string; name: string }
  version: number
  status: "DRAFT" | "CONFIRMED" | "SUPERSEDED"
  statusLabel: string
  rules: BillingRules
  totalAmount: string
  linesCount: number
  issuesCount: number
  note: string
  createdBy: { id: string; name: string | null }
  createdAt: string
  confirmedBy: { id: string; name: string | null } | null
  confirmedAt: string | null
}

export type ChargeLine = {
  id: string
  meter: { id: string; serialNumber: string; resource: string; unit: string; resourceLabel: string }
  premise: { id: string; number: string } | null
  status: "OK" | "ISSUE" | "UNASSIGNED"
  statusLabel: string
  /** Составляющая тарифа: "water", "wastewater"; "" - единственная. */
  component: string
  sharePercent: string | null
  consumption: string | null
  amount: string | null
  unit: string
  issueCode: string | null
  issueMessage: string | null
  details: {
    serialNumber: string
    priceBasis?: "GROSS" | "NET"
    eventIds?: string[]
    meterConsumption?: string
    meterAmount?: string
    opening?: MeterChargeSuccess["opening"]
    closing?: MeterChargeSuccess["closing"]
    carriedOverPeriods?: string[]
    splitByDays?: boolean
    tariffs?: MeterChargeSuccess["lines"]
  }
}

export const TARIFF_SPLIT_LABELS: Record<BillingRules["tariffSplit"], string> = {
  PROPORTIONAL_DAYS: "без показания на дату смены — делить расход по дням",
  BOUNDARY_ONLY: "без показания на дату смены — не начислять",
}

export const MISSING_PERIOD_LABELS: Record<BillingRules["missingPeriod"], string> = {
  CARRY_OVER: "пропущенный период — расход переносится в следующий",
  REQUIRE_PREVIOUS: "пропущенный период — не начислять до показания",
}

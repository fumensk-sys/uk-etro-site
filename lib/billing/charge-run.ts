/**
 * Строки расчёта начислений здания за период (ТЗ 3.5.3–3.5.4). Чистая функция: на вход —
 * приборы с действующими показаниями, событиями и долями, тарифы и правила; на выход —
 * строки по помещениям с использованными показаниями и версиями тарифов либо причины.
 */

import {
  calculateMeterCharge,
  distributeToPremises,
  type BillingRules,
  type CalcEvent,
  type CalcReading,
  type CalcTariff,
  type ChargeIssue,
  type MeterChargeSuccess,
  type ShareInput,
} from "./calc"
import { Rational } from "./decimal"
import { cycleEnd, type IsoDate, type Period } from "./period"
import { selectTariffGroups, type CurrentTariff } from "./tariffs"

export type RunMeter = {
  id: string
  serialNumber: string
  resource: string
  unit: string
  coefficient: string
  installedAt: IsoDate
  initialValue: string
  /** День начала расчётного периода прибора (1 — календарный месяц). */
  periodStartDay?: number
  premiseId: string | null
  isShared: boolean
  shares: ShareInput[]
  readings: CalcReading[]
  events: CalcEvent[]
}

export type ChargeLineDetails = {
  serialNumber: string
  /** Составляющая тарифа («water», «wastewater»; "" — единственная). */
  component?: string
  /** Цена в расчёте: с НДС (GROSS) или без (NET). */
  priceBasis?: "GROSS" | "NET"
  /** Расход и сумма по прибору целиком (для общего — до деления по долям). */
  meterConsumption?: string
  meterAmount?: string
  /** Коэффициент трансформации, действовавший в расчёте (при замене — значения через « / »). */
  coefficient?: string
  opening?: MeterChargeSuccess["opening"]
  closing?: MeterChargeSuccess["closing"]
  /** Отрезки между показаниями и заменами: даты, показания на границе, расход по каждому. */
  segments?: MeterChargeSuccess["segments"]
  readingIds?: string[]
  eventIds?: string[]
  carriedOverPeriods?: string[]
  splitByDays?: boolean
  tariffs?: MeterChargeSuccess["lines"]
}

export type ChargeLineDraft = {
  meterId: string
  component?: string
  premiseId: string | null
  status: "OK" | "ISSUE" | "UNASSIGNED"
  sharePercent: string | null
  consumption: string | null
  amount: string | null
  unit: string
  issueCode: string | null
  issueMessage: string | null
  details: ChargeLineDetails
}

function issueLine(meter: RunMeter, issue: ChargeIssue, base: ChargeLineDetails): ChargeLineDraft {
  return {
    meterId: meter.id,
    premiseId: meter.isShared ? null : meter.premiseId,
    status: "ISSUE",
    sharePercent: null,
    consumption: null,
    amount: null,
    unit: meter.unit,
    issueCode: issue.code,
    issueMessage: issue.message,
    details: base,
  }
}

export function buildChargeLines(input: {
  period: Period
  buildingId: string
  meters: RunMeter[]
  tariffs: CurrentTariff[]
  rules: BillingRules
}): ChargeLineDraft[] {
  const lines: ChargeLineDraft[] = []
  for (const meter of input.meters) {
    const startDay = meter.periodStartDay ?? 1
    if (meter.installedAt >= cycleEnd(input.period, startDay)) continue
    const groups = selectTariffGroups(input.tariffs, meter.resource, input.buildingId, input.rules.priceBasis ?? "GROSS")
    // Нет тарифов — одна строка с причиной (расчёт сам вернёт NO_TARIFF), а не молчаливый ноль.
    const components = groups.size > 0 ? [...groups.keys()].sort() : [""]
    for (const component of components) {
      lines.push(...meterComponentLines(input, meter, component, groups.get(component) ?? [], startDay))
    }
  }
  return lines
}

function meterComponentLines(
  input: { period: Period; rules: BillingRules },
  meter: RunMeter,
  component: string,
  tariffs: CalcTariff[],
  startDay: number,
): ChargeLineDraft[] {
  const lines: ChargeLineDraft[] = []
  {
    const base: ChargeLineDetails = { serialNumber: meter.serialNumber, component, priceBasis: input.rules.priceBasis ?? "GROSS" }
    const charge = calculateMeterCharge({
      meter: {
        id: meter.id,
        unit: meter.unit,
        coefficient: meter.coefficient,
        installedAt: meter.installedAt,
        initialValue: meter.initialValue,
        periodStartDay: startDay,
      },
      period: input.period,
      readings: meter.readings,
      events: meter.events,
      tariffs,
      rules: input.rules,
    })
    if (!charge.ok) {
      lines.push({ ...issueLine(meter, charge.issue, base), component })
      return lines
    }
    const coefficients = [...new Set(charge.segments.map((segment) => segment.coefficient))]
    const details: ChargeLineDetails = {
      ...base,
      meterConsumption: charge.consumption,
      meterAmount: charge.amount,
      coefficient: coefficients.join(" / "),
      opening: charge.opening,
      closing: charge.closing,
      segments: charge.segments,
      readingIds: charge.readingIds,
      eventIds: charge.eventIds,
      carriedOverPeriods: charge.carriedOverPeriods,
      splitByDays: charge.splitByDays,
      tariffs: charge.lines,
    }
    if (!meter.isShared && !meter.premiseId) {
      lines.push({
        meterId: meter.id,
        component,
        premiseId: null,
        status: "UNASSIGNED",
        sharePercent: null,
        consumption: charge.consumption,
        amount: charge.amount,
        unit: meter.unit,
        issueCode: null,
        issueMessage: null,
        details,
      })
      return lines
    }
    const distributed = distributeToPremises(charge, { premiseId: meter.premiseId, isShared: meter.isShared, shares: meter.shares })
    if (!distributed.ok) {
      lines.push({ ...issueLine(meter, distributed.issue, details), component })
      return lines
    }
    for (const part of distributed.lines) {
      lines.push({
        meterId: meter.id,
        component,
        premiseId: part.premiseId,
        status: "OK",
        sharePercent: meter.isShared ? part.percent : null,
        consumption: part.consumption,
        amount: part.amount,
        unit: meter.unit,
        issueCode: null,
        issueMessage: null,
        details,
      })
    }
  }
  return lines
}

/** Итог расчёта — только начисленные на помещения строки; причины считаются отдельно. */
export function summarizeLines(lines: ChargeLineDraft[]) {
  const totalAmount = Rational.sum(lines.filter((line) => line.status === "OK").map((line) => line.amount ?? "0"))
  return {
    totalAmount: totalAmount.toFixed(2),
    linesCount: lines.length,
    issuesCount: lines.filter((line) => line.status === "ISSUE").length,
  }
}

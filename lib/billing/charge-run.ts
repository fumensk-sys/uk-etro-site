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
  type ChargeIssue,
  type MeterChargeSuccess,
  type ShareInput,
} from "./calc"
import { Rational } from "./decimal"
import { periodEnd, type IsoDate, type Period } from "./period"
import { selectTariffs, type CurrentTariff } from "./tariffs"

export type RunMeter = {
  id: string
  serialNumber: string
  resource: string
  unit: string
  coefficient: string
  installedAt: IsoDate
  initialValue: string
  premiseId: string | null
  isShared: boolean
  shares: ShareInput[]
  readings: CalcReading[]
  events: CalcEvent[]
}

export type ChargeLineDetails = {
  serialNumber: string
  /** Расход и сумма по прибору целиком (для общего — до деления по долям). */
  meterConsumption?: string
  meterAmount?: string
  opening?: MeterChargeSuccess["opening"]
  closing?: MeterChargeSuccess["closing"]
  readingIds?: string[]
  eventIds?: string[]
  carriedOverPeriods?: string[]
  splitByDays?: boolean
  tariffs?: MeterChargeSuccess["lines"]
}

export type ChargeLineDraft = {
  meterId: string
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
  const end = periodEnd(input.period)
  for (const meter of input.meters) {
    if (meter.installedAt >= end) continue
    const base: ChargeLineDetails = { serialNumber: meter.serialNumber }
    const charge = calculateMeterCharge({
      meter: { id: meter.id, unit: meter.unit, coefficient: meter.coefficient, installedAt: meter.installedAt, initialValue: meter.initialValue },
      period: input.period,
      readings: meter.readings,
      events: meter.events,
      tariffs: selectTariffs(input.tariffs, meter.resource, input.buildingId),
      rules: input.rules,
    })
    if (!charge.ok) {
      lines.push(issueLine(meter, charge.issue, base))
      continue
    }
    const details: ChargeLineDetails = {
      ...base,
      meterConsumption: charge.consumption,
      meterAmount: charge.amount,
      opening: charge.opening,
      closing: charge.closing,
      readingIds: charge.readingIds,
      eventIds: charge.eventIds,
      carriedOverPeriods: charge.carriedOverPeriods,
      splitByDays: charge.splitByDays,
      tariffs: charge.lines,
    }
    if (!meter.isShared && !meter.premiseId) {
      lines.push({
        meterId: meter.id,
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
      continue
    }
    const distributed = distributeToPremises(charge, { premiseId: meter.premiseId, isShared: meter.isShared, shares: meter.shares })
    if (!distributed.ok) {
      lines.push(issueLine(meter, distributed.issue, details))
      continue
    }
    for (const part of distributed.lines) {
      lines.push({
        meterId: meter.id,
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

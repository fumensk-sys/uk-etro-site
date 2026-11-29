/**
 * Расшифровка строки расчёта начислений по участкам тарифа (ТЗ 3.5.3-3.5.4): (текущее - предыдущее) x коэффициент = расход,
 * тариф без НДС, НДС, тариф с НДС, сумма без НДС и с НДС, смена тарифа внутри периода.
 *
 * Данные - только то, что сохранено в строке расчёта (details) и справочник тарифов. Показания на границе тарифа и
 * коэффициент восстанавливаются из расхода участков; если в расчёте была замена прибора или деление по дням, значения
 * по участкам не выводятся (hasValues = false), остаются расход, тариф и суммы.
 */

import { Rational } from "@/lib/billing/decimal"
import { addDays, isIsoDate } from "@/lib/billing/period"

export type TariffInfo = {
  id: string
  version: number
  /** Цена без НДС. */
  price: string | null
  vatRate: string
  priceWithVat: string | null
  validFrom: string
  validTo: string | null
  component: string
}

type PointRef = { type: string; date?: string; value?: string; initialValue?: string }

export type BreakdownInput = {
  status: "OK" | "ISSUE" | "UNASSIGNED"
  sharePercent: string | null
  consumption: string | null
  amount: string | null
  details: {
    priceBasis?: "GROSS" | "NET"
    meterConsumption?: string
    /** Коэффициент трансформации, сохранённый расчётом (при замене — значения через « / »). */
    coefficient?: string
    opening?: PointRef
    closing?: PointRef
    eventIds?: string[]
    splitByDays?: boolean
    carriedOverPeriods?: string[]
    segments?: Array<{
      from: PointRef
      to: PointRef
      difference: string
      coefficient: string
      consumption: string
    }>
    tariffs?: Array<{ tariffId: string; tariffVersion: number; price: string; days: number; consumption: string; amount: string }>
  }
}

export type BreakdownSlice = {
  key: string
  from: string | null
  to: string | null
  previous: string | null
  current: string | null
  coefficient: string | null
  consumption: string
  days: number
  tariffVersion: number
  tariffFrom: string | null
  tariffTo: string | null
  priceNet: string | null
  vatRate: string | null
  priceGross: string | null
  amountNet: string | null
  amountVat: string | null
  amountGross: string | null
}

export type BreakdownTotals = { consumption: string | null; net: string | null; vat: string | null; gross: string | null }

export type LineBreakdown = {
  slices: BreakdownSlice[]
  hasValues: boolean
  splitByDays: boolean
  /** Даты смены тарифа между соседними участками: подпись «Тариф сменился 01.10». */
  tariffChanges: Array<string | null>
  share: { percent: string; consumption: string | null } | null
  total: BreakdownTotals
  billed: boolean
  carriedOver: string[]
}

function money(value: Rational) {
  return value.round(2).toFixed(2)
}

function pointValue(point: PointRef | undefined) {
  if (!point) return null
  if (point.type === "EVENT") return point.initialValue ?? null
  return point.value ?? null
}

function trimNumber(value: Rational, scale: number) {
  const text = value.toFixed(scale)
  return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text
}

export function buildLineBreakdown(line: BreakdownInput, tariffs: ReadonlyMap<string, TariffInfo>): LineBreakdown {
  const details = line.details
  const basis = details.priceBasis ?? "GROSS"
  const pieces = details.tariffs ?? []
  const hasEvents = (details.eventIds?.length ?? 0) > 0
  const splitByDays = Boolean(details.splitByDays)
  const opening = pointValue(details.opening)
  const closing = pointValue(details.closing)

  // Коэффициент приходит сохранённым в details; старые расчёты без него восстанавливаются по расходу.
  // Несколько коэффициентов (была замена прибора) одной строкой показываем как есть.
  const storedCoefficient = details.coefficient?.trim() || null
  let coefficient: Rational | null =
    storedCoefficient && !storedCoefficient.includes("/") ? Rational.tryParse(storedCoefficient) : null
  if (!coefficient && !hasEvents && opening !== null && closing !== null && details.meterConsumption !== undefined) {
    const difference = Rational.parse(closing).sub(opening)
    if (difference.isPositive()) coefficient = Rational.parse(details.meterConsumption).div(difference)
  }
  const reconstruct = !hasEvents && !splitByDays && coefficient !== null && opening !== null && closing !== null

  const slices: BreakdownSlice[] = []
  let cursorValue = opening !== null ? Rational.parse(opening) : null
  let cursorDate: string | null = details.opening?.date && isIsoDate(details.opening.date) ? details.opening.date : null
  pieces.forEach((piece, index) => {
    const last = index === pieces.length - 1
    const info = tariffs.get(piece.tariffId)
    const consumption = Rational.parse(piece.consumption)
    const vatKnown = info !== undefined
    const vatRate = info ? info.vatRate : null

    const used = piece.price
    const priceNet = basis === "NET" ? used : (info?.price ?? null)
    const priceGross = basis === "GROSS" ? used : (info?.priceWithVat ?? (info && Rational.parse(info.vatRate).isZero() ? info.price : null))

    let amountNet: string | null = null
    let amountGross: string | null = null
    if (basis === "GROSS") {
      amountGross = piece.amount
      amountNet = priceNet !== null ? money(consumption.mul(priceNet)) : null
    } else {
      amountNet = piece.amount
      amountGross = vatKnown && vatRate !== null ? money(Rational.parse(piece.amount).mul(Rational.ONE.add(Rational.parse(vatRate).div(Rational.HUNDRED)))) : null
    }
    const amountVat = amountNet !== null && amountGross !== null ? money(Rational.parse(amountGross).sub(amountNet)) : null

    let previous: string | null = null
    let current: string | null = null
    let from: string | null = null
    let to: string | null = null
    if (reconstruct && cursorValue !== null && coefficient !== null) {
      previous = trimNumber(cursorValue, 4)
      const next = last ? Rational.parse(closing as string) : cursorValue.add(consumption.div(coefficient))
      current = trimNumber(next, 4)
      cursorValue = next
      from = cursorDate
      to = last ? (details.closing?.date ?? null) : cursorDate ? addDays(cursorDate, piece.days) : null
      cursorDate = to
    }

    slices.push({
      key: `${piece.tariffId}-${index}`,
      from,
      to,
      previous,
      current,
      coefficient: coefficient !== null ? trimNumber(coefficient, 4) : storedCoefficient,
      consumption: piece.consumption,
      days: piece.days,
      tariffVersion: piece.tariffVersion,
      tariffFrom: info?.validFrom ?? null,
      tariffTo: info?.validTo ?? null,
      priceNet,
      vatRate,
      priceGross,
      amountNet,
      amountVat,
      amountGross,
    })
  })

  const tariffChanges = slices.slice(1).map((slice, index) => {
    const before = slices[index]
    if (before.tariffVersion === slice.tariffVersion && before.priceNet === slice.priceNet && before.priceGross === slice.priceGross) return null
    return slice.tariffFrom ?? slice.from
  })

  const share = line.sharePercent ? { percent: line.sharePercent, consumption: line.consumption } : null
  const factor = share ? Rational.parse(share.percent).div(Rational.HUNDRED) : Rational.ONE
  const everyNet = slices.length > 0 && slices.every((slice) => slice.amountNet !== null)
  const everyGross = slices.length > 0 && slices.every((slice) => slice.amountGross !== null)
  let net: string | null = null
  let gross: string | null = null
  if (basis === "GROSS") {
    gross = line.amount
    net = everyNet ? money(Rational.sum(slices.map((slice) => slice.amountNet as string)).mul(factor)) : null
  } else {
    net = line.amount
    gross = everyGross ? money(Rational.sum(slices.map((slice) => slice.amountGross as string)).mul(factor)) : null
  }
  const vat = net !== null && gross !== null ? money(Rational.parse(gross).sub(net)) : null

  return {
    slices,
    hasValues: reconstruct,
    splitByDays,
    tariffChanges,
    share,
    total: { consumption: line.consumption, net, vat, gross },
    billed: line.status === "OK",
    carriedOver: details.carriedOverPeriods ?? [],
  }
}

/** Итог расчёта: к начислению (как посчитал сервер) и его состав без НДС и НДС, если он известен по всем строкам. */
export function runTotals(totalAmount: string, breakdowns: LineBreakdown[], basis: "GROSS" | "NET" = "GROSS"): BreakdownTotals {
  const billed = breakdowns.filter((item) => item.billed)
  if (basis === "NET") {
    const known = billed.length > 0 && billed.every((item) => item.total.gross !== null)
    const gross = known ? money(Rational.sum(billed.map((item) => item.total.gross as string))) : null
    return { consumption: null, net: totalAmount, vat: gross !== null ? money(Rational.parse(gross).sub(totalAmount)) : null, gross }
  }
  const known = billed.length > 0 && billed.every((item) => item.total.net !== null)
  const net = known ? money(Rational.sum(billed.map((item) => item.total.net as string))) : null
  const vat = net !== null ? money(Rational.parse(totalAmount).sub(net)) : null
  return { consumption: null, net, vat, gross: totalAmount }
}

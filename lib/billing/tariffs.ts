/**
 * Тарифы (ТЗ 3.5.3): цена за единицу ресурса с датами действия. Тариф здания действует
 * вместо общего тарифа этого ресурса; общий (buildingId = null) — для зданий без своего.
 * Исправление создаёт новую версию: выполненные расчёты ссылаются на прежнюю.
 *
 * Составляющие (component): один прибор — несколько начислений, например вода по счётчику холодной
 * воды — «питьевая вода» и «водоотведение» (уведомление о ценах 2026). "" — единственная составляющая.
 * НДС: цена хранится без НДС (price), ставка — vatRate, цена с НДС за единицу округляется до копеек
 * (priceWithVat), как в уведомлении; какая цена идёт в расчёт — правило priceBasis.
 */

import type { CalcTariff, PriceBasis } from "./calc"
import { Rational } from "./decimal"
import { formatDateRu, isIsoDate, type IsoDate } from "./period"

export const TARIFF_PRICE_SCALE = 4
const TARIFF_PRICE_MAX_INTEGER_DIGITS = 10
const COMPONENT = /^[a-z0-9_-]{0,40}$/

export type TariffScope = { resource: string; buildingId: string | null; component?: string }

export type CurrentTariff = TariffScope & {
  id: string
  version: number
  name: string
  unit: string
  price: string
  component?: string
  /** НДС, %; нет или 0 — цена без НДС идёт в расчёт как есть. */
  vatRate?: string
  priceWithVat?: string | null
  validFrom: IsoDate
  validTo: IsoDate | null
}

export type TariffDraft = { price: string; validFrom: string; validTo: string | null; vatRate?: string; component?: string }

export type TariffCheck =
  | { ok: true; price: Rational; vatRate: Rational; priceWithVat: Rational; component: string; validFrom: IsoDate; validTo: IsoDate | null }
  | { ok: false; code: string; message: string; details?: Record<string, string> }

function overlaps(a: { validFrom: IsoDate; validTo: IsoDate | null }, b: { validFrom: IsoDate; validTo: IsoDate | null }) {
  const aEnd = a.validTo ?? "9999-12-31"
  const bEnd = b.validTo ?? "9999-12-31"
  return a.validFrom <= bEnd && b.validFrom <= aEnd
}

/** Цена с НДС за единицу, до копеек: 23,45 × 1,22 = 28,609 → 28,61. */
export function grossUnitPrice(price: Rational | string, vatRate: Rational | string): Rational {
  const net = typeof price === "string" ? Rational.parse(price) : price
  const rate = typeof vatRate === "string" ? Rational.parse(vatRate) : vatRate
  return net.mul(Rational.ONE.add(rate.div(Rational.HUNDRED))).round(2)
}

/** Цена, которую тариф даёт в расчёт по правилу priceBasis. */
export function effectivePrice(tariff: Pick<CurrentTariff, "price" | "vatRate" | "priceWithVat">, basis: PriceBasis): string {
  if (basis === "NET") return tariff.price
  if (tariff.priceWithVat) return tariff.priceWithVat
  const rate = tariff.vatRate ?? "0"
  // Без НДС цена с НДС совпадает с ценой: не округляем до копеек, чтобы не менять тарифы с 4 знаками.
  if (Rational.parse(rate).isZero()) return tariff.price
  return grossUnitPrice(tariff.price, rate).toFixed(2)
}

/** Цена, НДС и даты тарифа; сроки не пересекаются с действующими тарифами той же области и составляющей. */
export function checkTariff(draft: TariffDraft, scope: TariffScope, current: CurrentTariff[], replacingId?: string): TariffCheck {
  const price = Rational.tryParse(draft.price)
  const places = price?.decimalPlaces()
  if (
    !price ||
    price.isNegative() ||
    places === null ||
    places === undefined ||
    places > TARIFF_PRICE_SCALE ||
    price.floor().toString().replace("-", "").length > TARIFF_PRICE_MAX_INTEGER_DIGITS
  ) {
    return { ok: false, code: "INVALID_PRICE", message: "Цена — неотрицательное число, не больше 4 знаков после точки." }
  }
  const vatRate = Rational.tryParse(draft.vatRate ?? "0")
  if (!vatRate || vatRate.isNegative() || vatRate.gt(Rational.HUNDRED) || (vatRate.decimalPlaces() ?? 3) > 2) {
    return { ok: false, code: "INVALID_VAT", message: "Ставка НДС — от 0 до 100 %, не больше 2 знаков после точки." }
  }
  const component = (draft.component ?? scope.component ?? "").trim().toLowerCase()
  if (!COMPONENT.test(component)) {
    return { ok: false, code: "INVALID_COMPONENT", message: "Составляющая тарифа — латиница, цифры, «_» или «-», до 40 знаков." }
  }
  if (!isIsoDate(draft.validFrom)) return { ok: false, code: "INVALID_DATE", message: "Дата начала действия в формате ГГГГ-ММ-ДД." }
  if (draft.validTo !== null && !isIsoDate(draft.validTo)) {
    return { ok: false, code: "INVALID_DATE", message: "Дата окончания действия в формате ГГГГ-ММ-ДД." }
  }
  const range = { validFrom: draft.validFrom, validTo: draft.validTo }
  if (range.validTo !== null && range.validTo < range.validFrom) {
    return { ok: false, code: "INVALID_DATE", message: "Тариф не может закончиться раньше, чем начнётся." }
  }
  const clash = current.find(
    (tariff) =>
      tariff.id !== replacingId &&
      tariff.resource === scope.resource &&
      tariff.buildingId === scope.buildingId &&
      (tariff.component ?? "") === component &&
      overlaps(tariff, range),
  )
  if (clash) {
    const until = clash.validTo ? ` по ${formatDateRu(clash.validTo)}` : " без срока"
    return {
      ok: false,
      code: "TARIFF_OVERLAP",
      message: `Сроки пересекаются с тарифом «${clash.name}» с ${formatDateRu(clash.validFrom)}${until}: сначала закройте его.`,
      details: { tariffId: clash.id },
    }
  }
  return { ok: true, price, vatRate, priceWithVat: grossUnitPrice(price, vatRate), component, validFrom: range.validFrom, validTo: range.validTo }
}

/** Тарифы для прибора здания по составляющим: свои тарифы здания по ресурсу, иначе общие. */
export function selectTariffGroups(current: CurrentTariff[], resource: string, buildingId: string, basis: PriceBasis = "GROSS"): Map<string, CalcTariff[]> {
  const ofResource = current.filter((tariff) => tariff.resource === resource)
  const own = ofResource.filter((tariff) => tariff.buildingId === buildingId)
  const chosen = own.length > 0 ? own : ofResource.filter((tariff) => tariff.buildingId === null)
  const groups = new Map<string, CalcTariff[]>()
  for (const tariff of chosen) {
    const key = tariff.component ?? ""
    groups.set(key, [
      ...(groups.get(key) ?? []),
      { id: tariff.id, version: tariff.version, unit: tariff.unit, price: effectivePrice(tariff, basis), validFrom: tariff.validFrom, validTo: tariff.validTo },
    ])
  }
  return groups
}

/** Совместимость: все тарифы ресурса без разбиения по составляющим. */
export function selectTariffs(current: CurrentTariff[], resource: string, buildingId: string, basis: PriceBasis = "GROSS"): CalcTariff[] {
  return [...selectTariffGroups(current, resource, buildingId, basis).values()].flat()
}

/**
 * Тарифы (ТЗ 3.5.3): цена за единицу ресурса с датами действия. Тариф здания действует
 * вместо общего тарифа этого ресурса; общий (buildingId = null) — для зданий без своего.
 * Исправление создаёт новую версию: выполненные расчёты ссылаются на прежнюю.
 */

import type { CalcTariff } from "./calc"
import { Rational } from "./decimal"
import { formatDateRu, isIsoDate, type IsoDate } from "./period"

export const TARIFF_PRICE_SCALE = 4
const TARIFF_PRICE_MAX_INTEGER_DIGITS = 10

export type TariffScope = { resource: string; buildingId: string | null }

export type CurrentTariff = TariffScope & {
  id: string
  version: number
  name: string
  unit: string
  price: string
  validFrom: IsoDate
  validTo: IsoDate | null
}

export type TariffDraft = { price: string; validFrom: string; validTo: string | null }

export type TariffCheck =
  | { ok: true; price: Rational; validFrom: IsoDate; validTo: IsoDate | null }
  | { ok: false; code: string; message: string; details?: Record<string, string> }

function overlaps(a: { validFrom: IsoDate; validTo: IsoDate | null }, b: { validFrom: IsoDate; validTo: IsoDate | null }) {
  const aEnd = a.validTo ?? "9999-12-31"
  const bEnd = b.validTo ?? "9999-12-31"
  return a.validFrom <= bEnd && b.validFrom <= aEnd
}

/** Цена и даты тарифа; сроки не пересекаются с действующими тарифами той же области. */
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
  return { ok: true, price, validFrom: range.validFrom, validTo: range.validTo }
}

/** Тарифы для прибора здания: свои тарифы здания по ресурсу, иначе общие. */
export function selectTariffs(current: CurrentTariff[], resource: string, buildingId: string): CalcTariff[] {
  const ofResource = current.filter((tariff) => tariff.resource === resource)
  const own = ofResource.filter((tariff) => tariff.buildingId === buildingId)
  const chosen = own.length > 0 ? own : ofResource.filter((tariff) => tariff.buildingId === null)
  return chosen.map((tariff) => ({
    id: tariff.id,
    version: tariff.version,
    unit: tariff.unit,
    price: tariff.price,
    validFrom: tariff.validFrom,
    validTo: tariff.validTo,
  }))
}

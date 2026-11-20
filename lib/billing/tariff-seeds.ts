/**
 * Тарифы 2026 из уведомления о ценах (Этап 2, «ДОП Информация от УК»): цена без НДС, НДС 22 %,
 * цена с НДС за единицу до копеек. Два срока: по 30.09.2026 и с 01.10.2026.
 * Электроэнергия здесь не задаётся: тариф вводит администратор (ТЗ 3.5.3, не зашивается в код).
 *
 * Применение — scripts/seed-stage2-reference.ts: идемпотентно, существующие тарифы той же области и
 * составляющей не перезаписываются (ручные правки администратора сохраняются).
 */
import type { MeterType } from "@prisma/client"

export type TariffSeed = {
  name: string
  resource: MeterType
  component: string
  unit: string
  price: string
  vatRate: string
  validFrom: string
  validTo: string | null
}

export const TARIFF_VAT_RATE_2026 = "22"

const H1_FROM = "2026-01-01"
const H1_TO = "2026-09-30"
const H2_FROM = "2026-10-01"

function pair(name: string, resource: MeterType, component: string, unit: string, before: string, after: string): TariffSeed[] {
  return [
    { name, resource, component, unit, price: before, vatRate: TARIFF_VAT_RATE_2026, validFrom: H1_FROM, validTo: H1_TO },
    { name, resource, component, unit, price: after, vatRate: TARIFF_VAT_RATE_2026, validFrom: H2_FROM, validTo: null },
  ]
}

/** Составляющие воды по счётчику ХВС: питьевая вода и водоотведение — две строки начислений. */
export const TARIFF_SEEDS_2026: readonly TariffSeed[] = [
  ...pair("Питьевая вода", "COLD_WATER", "water", "м³", "23.45", "25.95"),
  ...pair("Водоотведение", "COLD_WATER", "wastewater", "м³", "19.79", "23.74"),
  ...pair("Тепловая энергия", "HEATING", "", "Гкал", "1919.33", "2303.20"),
  // Прибор учёта подпитки назначает администратор (открытый вопрос протокола настройки).
  ...pair("Хим. очищенная вода для подпитки тепловых сетей", "MAKEUP_WATER", "", "м³", "31.00", "34.31"),
]

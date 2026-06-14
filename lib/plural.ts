const pluralRules = new Intl.PluralRules("ru-RU")

/**
 * Русские склонения: pluralRu(2, ["помещение", "помещения", "помещений"]) → "помещения".
 */
export function pluralRu(
  count: number,
  [one, few, many]: [string, string, string],
): string {
  switch (pluralRules.select(count)) {
    case "one":
      return one
    case "few":
      return few
    default:
      return many
  }
}

export function formatPrice(value: number): string {
  return value.toLocaleString("ru-RU")
}

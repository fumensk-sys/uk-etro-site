import { ArrowUpDown, Building, CalendarCheck, Maximize, Tag, Zap } from "lucide-react"
import { extractEngineeringSpecs } from "@/lib/catalog-engineering"
import type { Property } from "@/lib/types"
import { cn } from "@/lib/utils"

interface EngineeringSpecsProps {
  property: Pick<Property, "area" | "floor" | "title" | "description" | "features" | "status" | "availableFrom">
  variant: "card" | "detail"
  className?: string
}

/**
 * Инженерные характеристики помещения.
 * - На карточке каталога (variant="card"): чистая типографская строка фактов без вложенной коробки,
 *   без дубля статуса и без спама «По запросу» — показываются только реальные заполненные параметры.
 * - На странице объекта (variant="detail"): полная сетка 6 унифицированных параметров.
 */
export function EngineeringSpecs({ property, variant, className }: EngineeringSpecsProps) {
  const specs = extractEngineeringSpecs(property)

  if (variant === "detail") {
    const items = [
      { key: "area", label: "Площадь", value: specs.area, icon: Maximize },
      { key: "floor", label: "Этаж", value: specs.floor, icon: Building },
      { key: "power", label: "Электромощность", value: specs.power, icon: Zap },
      { key: "ceilingHeight", label: "Высота потолков", value: specs.ceilingHeight, icon: ArrowUpDown },
      { key: "purpose", label: "Назначение", value: specs.purpose, icon: Tag },
      { key: "availability", label: "Статус", value: specs.availability, icon: CalendarCheck },
    ] as const

    return (
      <section aria-labelledby="engineering-specs-heading" className={cn("mt-8", className)} data-testid="engineering-specs-detail">
        <h2 id="engineering-specs-heading" className="font-display text-2xl text-foreground">
          Технические характеристики
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 border-y border-border/80 py-5 sm:grid-cols-2 xl:grid-cols-3">
          {items.map(({ key, label, value, icon: Icon }) => (
            <div key={key} data-testid={`spec-${key}`} className="flex items-start gap-3">
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-brass">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 break-words text-base font-medium text-foreground tabular-nums">{value}</dd>
              </div>
            </div>
          ))}
        </dl>
      </section>
    )
  }

  // На карточке каталога выводим только реальные параметры (без дублирования статуса и без спама «По запросу»)
  const cardItems: Array<{ key: string; label: string; value: string }> = [
    { key: "area", label: "Площадь", value: specs.area },
    { key: "floor", label: "Этаж", value: specs.floor },
    { key: "purpose", label: "Назначение", value: specs.purpose },
  ]
  if (specs.power !== "По запросу") {
    cardItems.push({ key: "power", label: "Мощность", value: specs.power })
  }
  if (specs.ceilingHeight !== "По запросу") {
    cardItems.push({ key: "ceilingHeight", label: "Потолки", value: specs.ceilingHeight })
  }

  return (
    <dl
      data-testid="engineering-specs-card"
      className={cn(
        "grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-border/70 pt-3.5 text-sm @[480px]:grid-cols-3",
        className,
      )}
    >
      {cardItems.map(({ key, label, value }) => (
        <div key={key} className="min-w-0">
          <dt className="text-[13px] text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 font-medium text-foreground tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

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
 * 6 унифицированных инженерных параметров помещения для витрины /properties и карточки /properties/[id]:
 * площадь, этаж, электромощность, высота потолков, назначение, статус/дата освобождения.
 */
export function EngineeringSpecs({ property, variant, className }: EngineeringSpecsProps) {
  const specs = extractEngineeringSpecs(property)

  const items = [
    { key: "area", label: "Площадь", value: specs.area, icon: Maximize },
    { key: "floor", label: "Этаж", value: specs.floor, icon: Building },
    { key: "power", label: "Электромощность", value: specs.power, icon: Zap },
    { key: "ceilingHeight", label: "Высота потолков", value: specs.ceilingHeight, icon: ArrowUpDown },
    { key: "purpose", label: "Назначение", value: specs.purpose, icon: Tag },
    { key: "availability", label: "Статус", value: specs.availability, icon: CalendarCheck },
  ] as const

  if (variant === "detail") {
    return (
      <section aria-labelledby="engineering-specs-heading" className={cn("mt-8", className)} data-testid="engineering-specs-detail">
        <h2 id="engineering-specs-heading" className="font-display text-2xl text-foreground">
          Технические характеристики
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map(({ key, label, value, icon: Icon }) => (
            <div
              key={key}
              data-testid={`spec-${key}`}
              className="surface-1 flex items-start gap-3 rounded-2xl border border-border px-4 py-3.5"
            >
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-background-secondary text-brass">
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

  const cardTopItems = [
    { key: "area", label: "Площадь", value: specs.area, icon: Maximize },
    { key: "floor", label: "Этаж", value: specs.floor, icon: Building },
    { key: "power", label: "Мощность", value: specs.power, icon: Zap },
    { key: "ceilingHeight", label: "Потолки", value: specs.ceilingHeight, icon: ArrowUpDown },
  ] as const

  const cardFullRowItems = [
    { key: "purpose", label: "Назначение", value: specs.purpose, icon: Tag },
    { key: "availability", label: "Статус", value: specs.availability, icon: CalendarCheck },
  ] as const

  return (
    <dl
      data-testid="engineering-specs-card"
      className={cn(
        "grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border border-border/70 bg-background-secondary/45 px-3 py-2.5 text-sm",
        className,
      )}
    >
      {cardTopItems.map(({ key, label, value, icon: Icon }) => (
        <div key={key} className="min-w-0">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Icon className="h-3.5 w-3.5 shrink-0 text-brass" aria-hidden="true" />
            <span>{label}</span>
          </dt>
          <dd className="mt-0.5 font-medium text-foreground tabular-nums">{value}</dd>
        </div>
      ))}
      {cardFullRowItems.map(({ key, label, value, icon: Icon }) => (
        <div
          key={key}
          className="col-span-2 flex items-baseline justify-between gap-2 border-t border-border/50 pt-1.5"
        >
          <dt className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Icon className="h-3.5 w-3.5 shrink-0 text-brass" aria-hidden="true" />
            <span>{label}</span>
          </dt>
          <dd className="min-w-0 text-right font-medium text-foreground tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

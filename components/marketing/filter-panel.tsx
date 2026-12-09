"use client"

import { floorLabel } from "@/lib/format-ru"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { formatPrice } from "@/lib/plural"
import { cn } from "@/lib/utils"

export interface FilterBounds {
  maxArea: number
  maxPrice: number
  floors: number[]
}

interface FilterPanelProps {
  status: string
  onStatusChange: (value: string) => void
  floor: string
  onFloorChange: (value: string) => void
  areaRange: number[]
  onAreaChange: (value: number[]) => void
  priceRange: number[]
  onPriceChange: (value: number[]) => void
  bounds: FilterBounds
  activeFiltersCount: number
  onReset: () => void
  /** Вариант «Скоро освободится» есть только с модулем доступности помещений (ТЗ 3.7). */
  showSoon?: boolean
  /** Идентификатор-префикс: панель выводится дважды (боковая и в окне), id подписей не должны повторяться. */
  idPrefix?: string
}

/** Ползунок: бегунок крупнее и с невидимой областью нажатия 48 px (на телефоне цель не меньше 44 px). */
const SLIDER =
  "min-h-11 [&_[data-slot=slider-thumb]]:size-6 [&_[data-slot=slider-thumb]]:after:absolute [&_[data-slot=slider-thumb]]:after:-inset-3 [&_[data-slot=slider-thumb]]:after:content-['_']"

function OptionGroup({
  labelId,
  label,
  items,
  activeId,
  onSelect,
}: {
  labelId: string
  label: string
  items: Array<{ id: string; label: string }>
  activeId: string
  onSelect: (id: string) => void
}) {
  return (
    <div className="space-y-2.5" role="group" aria-labelledby={labelId}>
      <p id={labelId} className="text-sm font-medium leading-none text-foreground">
        {label}
      </p>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => {
          const active = item.id === activeId
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(item.id)}
              className={cn(
                "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium outline-none transition-[background-color,color,border-color] duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50",
                active
                  ? "border-primary bg-primary text-primary-foreground shadow-xs"
                  : "border-input bg-surface-1 text-foreground hover:border-primary/40 hover:bg-accent/60",
              )}
            >
              {item.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function FilterPanel({
  status,
  onStatusChange,
  floor,
  onFloorChange,
  areaRange,
  onAreaChange,
  priceRange,
  onPriceChange,
  bounds,
  activeFiltersCount,
  onReset,
  showSoon = false,
  idPrefix = "filters",
}: FilterPanelProps) {
  const statusItems = [
    { id: "all", label: "Все" },
    { id: "free", label: "Свободно" },
    ...(showSoon ? [{ id: "soon", label: "Скоро освободится" }] : []),
    { id: "occupied", label: "Занято" },
    { id: "maintenance", label: "На ремонте" },
  ]
  const floorItems = [
    { id: "all", label: "Любой этаж" },
    ...bounds.floors.map((value) => ({ id: String(value), label: floorLabel(value) })),
  ]

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-foreground">Фильтры</h2>
        <Button variant="ghost" className="min-h-11" onClick={onReset} disabled={activeFiltersCount === 0}>
          <X className="h-4 w-4" aria-hidden="true" />
          Сбросить
        </Button>
      </div>

      <OptionGroup
        labelId={`${idPrefix}-status`}
        label="Статус"
        items={statusItems}
        activeId={status}
        onSelect={onStatusChange}
      />

      {/* ТЗ 3.2: фильтрация по этажу */}
      <OptionGroup
        labelId={`${idPrefix}-floor`}
        label="Этаж"
        items={floorItems}
        activeId={floor}
        onSelect={onFloorChange}
      />

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Label>Площадь, м²</Label>
          <span className="text-sm tabular-nums text-muted-foreground">
            {areaRange[0]} — {areaRange[1]}
          </span>
        </div>
        <Slider
          min={0}
          max={bounds.maxArea}
          step={10}
          value={areaRange}
          onValueChange={onAreaChange}
          aria-label="Диапазон площади"
          className={SLIDER}
        />
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Label>Цена, ₽/мес</Label>
          <span className="text-sm tabular-nums text-muted-foreground">
            {formatPrice(priceRange[0])} — {formatPrice(priceRange[1])}
          </span>
        </div>
        <Slider
          min={0}
          max={bounds.maxPrice}
          step={5000}
          value={priceRange}
          onValueChange={onPriceChange}
          aria-label="Диапазон цены"
          className={SLIDER}
        />
      </div>
    </div>
  )
}

"use client"

import { floorLabel } from "@/lib/format-ru"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { SlidingTabs } from "@/components/ui/motion"
import { Slider } from "@/components/ui/slider"
import { formatPrice } from "@/lib/plural"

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

/** Чипы выбора: переносятся на новую строку, каждая не ниже 44 px, активная — с скользящей пилюлей. */
const CHIPS = "flex-wrap overflow-visible"

/** Ползунок: бегунок крупнее и с невидимой областью нажатия 48 px (на телефоне цель не меньше 44 px). */
const SLIDER = "min-h-11 [&_[data-slot=slider-thumb]]:size-6 [&_[data-slot=slider-thumb]]:after:absolute [&_[data-slot=slider-thumb]]:after:-inset-3 [&_[data-slot=slider-thumb]]:after:content-['_']"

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
  const floorItems = [{ id: "all", label: "Любой этаж" }, ...bounds.floors.map((value) => ({ id: String(value), label: floorLabel(value) }))]

  return (
    <div className="space-y-7">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-xl">Фильтры</h2>
        <Button variant="ghost" className="min-h-11" onClick={onReset} disabled={activeFiltersCount === 0}>
          <X className="h-4 w-4" aria-hidden="true" />
          Сбросить
        </Button>
      </div>

      <div className="space-y-2.5" role="group" aria-labelledby={`${idPrefix}-status`}>
        <p id={`${idPrefix}-status`} className="text-sm font-medium leading-none">
          Статус
        </p>
        <SlidingTabs ariaCurrent="true" className={CHIPS} activeId={status} items={statusItems} onSelect={onStatusChange} />
      </div>

      {/* ТЗ 3.2: фильтрация по этажу */}
      <div className="space-y-2.5" role="group" aria-labelledby={`${idPrefix}-floor`}>
        <p id={`${idPrefix}-floor`} className="text-sm font-medium leading-none">
          Этаж
        </p>
        <SlidingTabs ariaCurrent="true" className={CHIPS} activeId={floor} items={floorItems} onSelect={onFloorChange} />
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Label>Площадь, м²</Label>
          <span className="text-sm tabular-nums text-muted-foreground">
            {areaRange[0]} — {areaRange[1]}
          </span>
        </div>
        <Slider min={0} max={bounds.maxArea} step={10} value={areaRange} onValueChange={onAreaChange} aria-label="Диапазон площади" className={SLIDER} />
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Label>Цена, ₽/мес</Label>
          <span className="text-sm tabular-nums text-muted-foreground">
            {formatPrice(priceRange[0])} — {formatPrice(priceRange[1])}
          </span>
        </div>
        <Slider min={0} max={bounds.maxPrice} step={5000} value={priceRange} onValueChange={onPriceChange} aria-label="Диапазон цены" className={SLIDER} />
      </div>
    </div>
  )
}

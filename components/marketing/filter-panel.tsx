"use client"

import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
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
}: FilterPanelProps) {
  return (
    <div className="space-y-7">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-xl">Фильтры</h2>
        <Button
          variant="ghost"
          size="sm"
          onClick={onReset}
          disabled={activeFiltersCount === 0}
        >
          <X className="h-4 w-4" />
          Сбросить
        </Button>
      </div>

      <div className="space-y-2.5">
        <Label>Статус</Label>
        <Select value={status} onValueChange={onStatusChange}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Все статусы" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Все статусы</SelectItem>
            <SelectItem value="free">Свободно</SelectItem>
            {showSoon ? <SelectItem value="soon">Скоро освободится</SelectItem> : null}
            <SelectItem value="occupied">Занято</SelectItem>
            <SelectItem value="maintenance">На ремонте</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* ТЗ 3.2: фильтрация по этажу — реализована выпадающим списком */}
      <div className="space-y-2.5">
        <Label>Этаж</Label>
        <Select value={floor} onValueChange={onFloorChange}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Любой этаж" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Любой этаж</SelectItem>
            {bounds.floors.map((value) => (
              <SelectItem key={value} value={String(value)}>
                {value} этаж
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-4">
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
        />
      </div>

      <div className="space-y-4">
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
        />
      </div>
    </div>
  )
}

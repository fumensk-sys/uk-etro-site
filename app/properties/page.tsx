"use client"

import { useEffect, useMemo, useState } from "react"
import { Search, SlidersHorizontal, X, LayoutGrid, List } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Badge } from "@/components/ui/badge"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { PropertyCard } from "@/components/marketing/property-card"
import { mockProperties } from "@/lib/mock-data"

type ViewMode = "grid" | "list"

export default function PropertiesPage() {
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState<string>("all")
  const [areaRange, setAreaRange] = useState([0, 1000])
  const [priceRange, setPriceRange] = useState([0, 500000])
  const [viewMode, setViewMode] = useState<ViewMode>("grid")
  const [sortBy, setSortBy] = useState("price-asc")
  const [debouncedCount, setDebouncedCount] = useState(0)

  const filteredProperties = useMemo(() => {
    let result = mockProperties.filter((property) => {
      const searchTerm = search.toLowerCase()
      const matchesSearch =
        property.title.toLowerCase().includes(searchTerm) ||
        property.address.toLowerCase().includes(searchTerm)
      const matchesStatus = status === "all" || property.status === status
      const matchesArea = property.area >= areaRange[0] && property.area <= areaRange[1]
      const matchesPrice = property.price >= priceRange[0] && property.price <= priceRange[1]

      return matchesSearch && matchesStatus && matchesArea && matchesPrice
    })

    switch (sortBy) {
      case "price-asc":
        result.sort((a, b) => a.price - b.price)
        break
      case "price-desc":
        result.sort((a, b) => b.price - a.price)
        break
      case "area-asc":
        result.sort((a, b) => a.area - b.area)
        break
      case "area-desc":
        result.sort((a, b) => b.area - a.area)
        break
    }

    return result
  }, [search, status, areaRange, priceRange, sortBy])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedCount(filteredProperties.length)
    }, 300)

    return () => window.clearTimeout(timer)
  }, [filteredProperties.length])

  const activeFiltersCount = [
    status !== "all",
    areaRange[0] > 0 || areaRange[1] < 1000,
    priceRange[0] > 0 || priceRange[1] < 500000,
  ].filter(Boolean).length

  const resetFilters = () => {
    setStatus("all")
    setAreaRange([0, 1000])
    setPriceRange([0, 500000])
    setSearch("")
  }

  const FilterPanel = () => (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Фильтры</h2>
        <Button
          variant="ghost"
          size="sm"
          onClick={resetFilters}
          disabled={activeFiltersCount === 0}
        >
          <X className="mr-2 h-4 w-4" />
          Сбросить фильтры
        </Button>
      </div>

      <div className="space-y-2">
        <Label>Статус</Label>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger>
            <SelectValue placeholder="Все статусы" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Все статусы</SelectItem>
            <SelectItem value="free">Свободно</SelectItem>
            <SelectItem value="occupied">Занято</SelectItem>
            <SelectItem value="maintenance">На ремонте</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Label>Площадь, м²</Label>
          <span className="text-sm text-muted-foreground">
            {areaRange[0]} — {areaRange[1]}
          </span>
        </div>
        <Slider min={0} max={1000} step={10} value={areaRange} onValueChange={setAreaRange} />
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Label>Цена, ₽/мес</Label>
          <span className="text-sm text-muted-foreground">
            {priceRange[0].toLocaleString("ru-RU")} — {priceRange[1].toLocaleString("ru-RU")}
          </span>
        </div>
        <Slider
          min={0}
          max={500000}
          step={10000}
          value={priceRange}
          onValueChange={setPriceRange}
        />
      </div>
    </div>
  )

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main className="flex-1">
        <div className="border-b bg-muted/30">
          <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Помещения в аренду
            </h1>
            <p className="mt-2 text-lg text-muted-foreground">
              Найдите идеальное помещение для вашего бизнеса
            </p>
          </div>
        </div>

        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="lg:grid lg:grid-cols-4 lg:gap-8">
            <aside className="hidden lg:block">
              <div className="sticky top-24 rounded-xl border bg-card p-6">
                <FilterPanel />
              </div>
            </aside>

            <div className="lg:col-span-3">
              <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-1 items-center gap-3">
                  <div className="relative flex-1 max-w-md">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      placeholder="Поиск по названию или адресу..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="pl-9"
                    />
                  </div>

                  <Sheet>
                    <SheetTrigger asChild>
                      <Button variant="outline" size="icon" className="relative lg:hidden">
                        <SlidersHorizontal className="h-4 w-4" />
                        {activeFiltersCount > 0 && (
                          <Badge className="absolute -top-2 -right-2 h-5 w-5 rounded-full p-0 text-xs">
                            {activeFiltersCount}
                          </Badge>
                        )}
                      </Button>
                    </SheetTrigger>
                    <SheetContent side="left">
                      <SheetHeader>
                        <SheetTitle>Фильтры</SheetTitle>
                      </SheetHeader>
                      <div className="mt-6">
                        <FilterPanel />
                      </div>
                    </SheetContent>
                  </Sheet>
                </div>

                <div className="flex items-center gap-3">
                  <Select value={sortBy} onValueChange={setSortBy}>
                    <SelectTrigger className="w-[180px]">
                      <SelectValue placeholder="Сортировка" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="price-asc">Сначала дешевые</SelectItem>
                      <SelectItem value="price-desc">Сначала дорогие</SelectItem>
                      <SelectItem value="area-asc">По площади (возр.)</SelectItem>
                      <SelectItem value="area-desc">По площади (убыв.)</SelectItem>
                    </SelectContent>
                  </Select>

                  <div className="hidden items-center rounded-lg border p-1 sm:flex">
                    <Button
                      variant={viewMode === "grid" ? "secondary" : "ghost"}
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => setViewMode("grid")}
                    >
                      <LayoutGrid className="h-4 w-4" />
                    </Button>
                    <Button
                      variant={viewMode === "list" ? "secondary" : "ghost"}
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => setViewMode("list")}
                    >
                      <List className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>

              <div className="mb-4 text-sm text-muted-foreground">
                Найдено {debouncedCount} помещений
              </div>

              {filteredProperties.length > 0 ? (
                <div
                  className={
                    viewMode === "grid"
                      ? "grid gap-6 sm:grid-cols-2 xl:grid-cols-3"
                      : "space-y-4"
                  }
                >
                  {filteredProperties.map((property) => (
                    <PropertyCard key={property.id} property={property} />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
                  <Search className="h-12 w-12 text-muted-foreground/50" />
                  <h3 className="mt-4 text-lg font-semibold">Ничего не найдено</h3>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Попробуйте изменить параметры поиска или сбросить фильтры
                  </p>
                  <Button variant="outline" className="mt-4" onClick={resetFilters}>
                    Сбросить фильтры
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  )
}

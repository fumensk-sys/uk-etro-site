"use client"

import { useMemo, useState, useTransition } from "react"
import { useSearchParams } from "next/navigation"
import { Search, SlidersHorizontal, LayoutGrid, List, ChevronLeft, ChevronRight, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer"
import { StaggerList } from "@/components/ui/motion"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { PropertyCard } from "@/components/marketing/property-card"
import { CampusMasterplan } from "@/components/marketing/campus-masterplan"
import { FilterPanel, type FilterBounds } from "@/components/marketing/filter-panel"
import {
  extractEngineeringSpecs,
  groupMasterplanBuildings,
  sortCatalogProperties,
  type CatalogSortBy,
} from "@/lib/catalog-engineering"
import { formatArea } from "@/lib/format-ru"
import { pluralRu } from "@/lib/plural"
import type { Property } from "@/lib/types"

type ViewMode = "grid" | "list"

const PAGE_SIZE = 9

interface PropertiesClientProps {
  properties: Property[]
  /** Флаг доступности помещений (ТЗ 3.7): без него статуса «Скоро освободится» в каталоге нет. */
  showSoon?: boolean
}

export function PropertiesClient({ properties, showSoon = false }: PropertiesClientProps) {
  const searchParams = useSearchParams()

  // Границы фильтров выводятся из каталога, чтобы ни один объект не выпадал из выдачи
  const bounds: FilterBounds = useMemo(() => {
    const maxArea = Math.max(100, ...properties.map((p) => p.area))
    const maxPrice = Math.max(10000, ...properties.map((p) => p.price))
    return {
      maxArea: Math.ceil(maxArea / 50) * 50,
      maxPrice: Math.ceil(maxPrice / 10000) * 10000,
      floors: [...new Set(properties.map((p) => p.floor))].sort((a, b) => a - b),
    }
  }, [properties])

  const initialArea = useMemo(() => {
    const raw = searchParams.get("area")
    if (!raw) return null
    const [min, max] = raw.split("-").map((part) => Number.parseInt(part, 10))
    if (Number.isNaN(min)) return null
    return [min, Number.isNaN(max) || max === 0 ? bounds.maxArea : Math.min(max, bounds.maxArea)]
  }, [searchParams, bounds.maxArea])

  // Физические корпуса квартала (все записи БД по одному адресу объединены в один пин)
  const buildings = useMemo(() => groupMasterplanBuildings(properties), [properties])

  const buildingGroupBySiteKey = useMemo(
    () => new Map(buildings.map((item) => [item.siteKey, item])),
    [buildings],
  )

  const resolveInitialSiteKey = () => {
    const raw = searchParams.get("building")
    if (!raw || raw === "all") return "all"
    if (buildingGroupBySiteKey.has(raw)) return raw
    // Поддержка старых ссылок ?building=<buildingId> из БД
    const byLegacyId = buildings.find((item) => item.buildingIds.includes(raw))
    return byLegacyId ? byLegacyId.siteKey : "all"
  }

  const initialPriceMax = Number.parseInt(searchParams.get("priceMax") ?? "", 10)

  const [selectedSiteKey, setSelectedSiteKey] = useState<string>(resolveInitialSiteKey)
  const [search, setSearch] = useState(searchParams.get("q") ?? "")
  const [purpose, setPurpose] = useState(searchParams.get("purpose") ?? "")
  const [status, setStatus] = useState<string>(() => {
    const value = searchParams.get("status") ?? "all"
    return value === "soon" && !showSoon ? "all" : value
  })
  const [floor, setFloor] = useState<string>(searchParams.get("floor") ?? "all")
  const [areaRange, setAreaRange] = useState<number[]>(initialArea ?? [0, bounds.maxArea])
  const [priceRange, setPriceRange] = useState<number[]>([
    0,
    Number.isNaN(initialPriceMax) ? bounds.maxPrice : Math.min(initialPriceMax, bounds.maxPrice),
  ])
  const [viewMode, setViewMode] = useState<ViewMode>("grid")
  const [sortBy, setSortBy] = useState<CatalogSortBy>("available-first")
  const [page, setPage] = useState(1)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [, startFilterTransition] = useTransition()

  const selectedGroup = selectedSiteKey !== "all" ? buildingGroupBySiteKey.get(selectedSiteKey) ?? null : null

  const filteredProperties = useMemo(() => {
    const searchTerm = search.toLowerCase()
    const allowedBuildingIds = selectedGroup ? new Set(selectedGroup.buildingIds) : null

    const result = properties.filter((property) => {
      const matchesBuilding =
        !allowedBuildingIds || (property.buildingId ? allowedBuildingIds.has(property.buildingId) : false)
      const matchesSearch =
        property.title.toLowerCase().includes(searchTerm) ||
        property.address.toLowerCase().includes(searchTerm) ||
        (property.buildingName ?? "").toLowerCase().includes(searchTerm)
      const matchesPurpose = (() => {
        if (!purpose) return true
        const p = extractEngineeringSpecs(property).purpose.toLowerCase()
        if (purpose === "office") return p.includes("офис")
        if (purpose === "retail") return p.includes("торгов")
        if (purpose === "warehouse") return p.includes("склад") || p.includes("производ")
        return true
      })()
      const matchesStatus = status === "all" || property.status === status
      const matchesFloor = floor === "all" || property.floor === Number.parseInt(floor, 10)
      const matchesArea = property.area >= areaRange[0] && property.area <= areaRange[1]
      const matchesPrice = property.price >= priceRange[0] && property.price <= priceRange[1]

      return (
        matchesBuilding &&
        matchesSearch &&
        matchesPurpose &&
        matchesStatus &&
        matchesFloor &&
        matchesArea &&
        matchesPrice
      )
    })

    return sortCatalogProperties(result, sortBy)
  }, [properties, selectedGroup, search, purpose, status, floor, areaRange, priceRange, sortBy])

  const count = filteredProperties.length
  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageItems = filteredProperties.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  )

  const availableSummary = useMemo(() => {
    let availableCount = 0
    let availableArea = 0
    for (const item of properties) {
      if (item.status === "free" || item.status === "soon") {
        availableCount += 1
        availableArea += item.area
      }
    }
    return {
      count: availableCount,
      area: Math.round(availableArea * 10) / 10,
    }
  }, [properties])

  const syncBuildingUrl = (siteKey: string) => {
    if (typeof window === "undefined") return
    const url = new URL(window.location.href)
    if (siteKey !== "all") url.searchParams.set("building", siteKey)
    else url.searchParams.delete("building")
    window.history.replaceState(null, "", url)
  }

  const handleSiteChange = (siteKey: string) => {
    syncBuildingUrl(siteKey)
    startFilterTransition(() => {
      setSelectedSiteKey(siteKey)
      setPage(1)
    })
  }

  const activeFiltersCount = [
    selectedSiteKey !== "all",
    Boolean(purpose),
    status !== "all",
    floor !== "all",
    areaRange[0] > 0 || areaRange[1] < bounds.maxArea,
    priceRange[0] > 0 || priceRange[1] < bounds.maxPrice,
  ].filter(Boolean).length

  const resetFilters = () => {
    setSelectedSiteKey("all")
    syncBuildingUrl("all")
    setPurpose("")
    setStatus("all")
    setFloor("all")
    setAreaRange([0, bounds.maxArea])
    setPriceRange([0, bounds.maxPrice])
    setSearch("")
    setPage(1)
  }

  const handleStatusChange = (value: string) => {
    setStatus(value)
    setPage(1)
  }

  const handleFloorChange = (value: string) => {
    setFloor(value)
    setPage(1)
  }

  const handleAreaChange = (value: number[]) => {
    setAreaRange(value)
    setPage(1)
  }

  const handlePriceChange = (value: number[]) => {
    setPriceRange(value)
    setPage(1)
  }

  const handleSortChange = (value: string) => {
    setSortBy(value as CatalogSortBy)
    setPage(1)
  }

  const goToPage = (next: number) => {
    setPage(Math.min(Math.max(1, next), totalPages))
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" })
    }
  }

  const panelProps = {
    status,
    onStatusChange: handleStatusChange,
    floor,
    onFloorChange: handleFloorChange,
    areaRange,
    onAreaChange: handleAreaChange,
    priceRange,
    onPriceChange: handlePriceChange,
    bounds,
    activeFiltersCount,
    onReset: resetFilters,
    showSoon,
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <Header />

      <main className="flex-1">
        {/* Компактная архитектурная шапка каталога без плоской 250px зелёной полосы */}
        <section className="border-b border-border/70 bg-surface-1/70">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-4 sm:px-6 md:flex-row md:items-end md:justify-between lg:px-8 lg:py-5">
            <div className="min-w-0">
              <h1 className="font-display text-3xl leading-tight tracking-tight text-foreground sm:text-4xl">
                Помещения в аренду
              </h1>
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground sm:text-base">
                Офисы, торговые и выставочные площади в квартале ул. Планетной, 30, ул. Красина, 69 и пр-та Дзержинского, 1/4.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-baseline gap-x-5 gap-y-1 text-sm text-muted-foreground tabular-nums">
              <span>
                <strong className="font-semibold text-foreground">{properties.length}</strong>{" "}
                {pluralRu(properties.length, ["объект", "объекта", "объектов"])} в каталоге
              </span>
              {availableSummary.count > 0 ? (
                <span>
                  <strong className="font-semibold text-primary">{availableSummary.count}</strong>{" "}
                  свободно ({formatArea(availableSummary.area)})
                </span>
              ) : null}
            </div>
          </div>
        </section>

        <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
          <CampusMasterplan
            buildings={buildings}
            properties={properties}
            selectedSiteKey={selectedSiteKey}
            onSelectSite={handleSiteChange}
            enableIntroBreath
          />

          <div className="lg:grid lg:grid-cols-4 lg:items-start lg:gap-8">
            <aside className="hidden lg:block">
              <div className="sticky top-24 rounded-2xl border border-border bg-card p-6 shadow-sm">
                <FilterPanel {...panelProps} idPrefix="filters-side" />
              </div>
            </aside>

            <div className="lg:col-span-3">
              <div className="sticky top-16 z-30 -mx-4 mb-5 border-b border-border/60 bg-background/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:static lg:z-auto lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-1 items-center gap-3">
                    <div className="relative max-w-md flex-1">
                      <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                      <Input
                        placeholder="Поиск по названию"
                        aria-label="Поиск по названию или адресу"
                        value={search}
                        onChange={(e) => {
                          setSearch(e.target.value)
                          setPage(1)
                        }}
                        className="h-11 pl-10 text-base sm:text-sm"
                      />
                    </div>

                    <Drawer open={filtersOpen} onOpenChange={setFiltersOpen}>
                      <DrawerTrigger asChild>
                        <Button variant="outline" className="relative min-h-11 shrink-0 lg:hidden">
                          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                          Фильтры
                          {activeFiltersCount > 0 && (
                            <span className="inline-flex size-5 items-center justify-center rounded-full bg-primary text-xs tabular-nums text-primary-foreground">
                              {activeFiltersCount}
                              <span className="sr-only"> активных</span>
                            </span>
                          )}
                        </Button>
                      </DrawerTrigger>
                      <DrawerContent className="max-h-[88vh]">
                        <DrawerHeader className="sr-only">
                          <DrawerTitle>Фильтры</DrawerTitle>
                          <DrawerDescription>Статус, этаж, площадь и цена помещений</DrawerDescription>
                        </DrawerHeader>
                        <div className="overflow-y-auto px-4 pb-4 pt-2">
                          <FilterPanel {...panelProps} idPrefix="filters-drawer" />
                        </div>
                        <DrawerFooter className="border-t border-border/70">
                          <DrawerClose asChild>
                            <Button size="lg" className="w-full">
                              Показать <span className="tabular-nums">{count}</span>{" "}
                              {pluralRu(count, ["помещение", "помещения", "помещений"])}
                            </Button>
                          </DrawerClose>
                        </DrawerFooter>
                      </DrawerContent>
                    </Drawer>
                  </div>

                  <div className="flex items-center gap-3">
                    <Select value={sortBy} onValueChange={handleSortChange}>
                      <SelectTrigger className="w-full min-w-0 data-[size=default]:h-11 sm:w-[200px]" aria-label="Сортировка">
                        <SelectValue placeholder="Сортировка" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="available-first">Сначала свободные</SelectItem>
                        <SelectItem value="price-asc">Сначала дешевле</SelectItem>
                        <SelectItem value="price-desc">Сначала дороже</SelectItem>
                        <SelectItem value="area-asc">По площади (возр.)</SelectItem>
                        <SelectItem value="area-desc">По площади (убыв.)</SelectItem>
                      </SelectContent>
                    </Select>

                    <div className="hidden items-center gap-1 rounded-full border border-border p-1 sm:flex">
                      <Button
                        variant={viewMode === "grid" ? "secondary" : "ghost"}
                        size="icon"
                        className="size-11"
                        onClick={() => setViewMode("grid")}
                        aria-label="Показать сеткой"
                        aria-pressed={viewMode === "grid"}
                      >
                        <LayoutGrid className="h-4 w-4" />
                      </Button>
                      <Button
                        variant={viewMode === "list" ? "secondary" : "ghost"}
                        size="icon"
                        className="size-11"
                        onClick={() => setViewMode("list")}
                        aria-label="Показать списком"
                        aria-pressed={viewMode === "list"}
                      >
                        <List className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
                  Найдено {count} {pluralRu(count, ["помещение", "помещения", "помещений"])}
                  {selectedGroup ? ` · корпус: ${selectedGroup.name}` : ""}
                </p>
                {selectedGroup ? (
                  <button
                    type="button"
                    onClick={() => handleSiteChange("all")}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-surface-1 px-3.5 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent"
                  >
                    <span>{selectedGroup.shortAddress}</span>
                    <X className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              {count > 0 ? (
                <>
                  <StaggerList
                    trigger="mount"
                    className={
                      viewMode === "grid"
                        ? "property-grid-subgrid grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3"
                        : "space-y-5"
                    }
                  >
                    {pageItems.map((property, index) => (
                      <PropertyCard
                        key={property.id}
                        property={property}
                        variant={viewMode}
                        priority={currentPage === 1 && index < 3}
                      />
                    ))}
                  </StaggerList>

                  {totalPages > 1 && (
                    <nav
                      className="mt-10 flex flex-wrap items-center justify-center gap-2"
                      aria-label="Страницы каталога"
                    >
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-11"
                        onClick={() => goToPage(currentPage - 1)}
                        disabled={currentPage === 1}
                        aria-label="Предыдущая страница"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      {Array.from({ length: totalPages }, (_, index) => index + 1).map((number) => (
                        <Button
                          key={number}
                          variant={number === currentPage ? "default" : "ghost"}
                          size="icon"
                          className="size-11 tabular-nums"
                          onClick={() => goToPage(number)}
                          aria-label={`Страница ${number}`}
                          aria-current={number === currentPage ? "page" : undefined}
                        >
                          {number}
                        </Button>
                      ))}
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-11"
                        onClick={() => goToPage(currentPage + 1)}
                        disabled={currentPage === totalPages}
                        aria-label="Следующая страница"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </nav>
                  )}
                </>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-border py-20 text-center">
                  <span className="flex h-14 w-14 items-center justify-center rounded-full bg-accent">
                    <Search className="h-6 w-6 text-accent-foreground" aria-hidden="true" />
                  </span>
                  <h3 className="mt-5 font-display text-2xl">Ничего не найдено</h3>
                  <p className="mt-2 max-w-sm text-sm text-muted-foreground">
                    Попробуйте изменить параметры поиска или сбросить фильтры
                  </p>
                  <Button variant="outline" className="mt-6 min-h-11" onClick={resetFilters}>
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

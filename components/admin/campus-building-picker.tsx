"use client"

import { useCallback, useState } from "react"
import { Building2, CheckCircle2, Map as MapIcon, MapPin, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  CampusMasterplanScene,
  type BuildingVisualState,
} from "@/components/marketing/campus-masterplan-scene"
import {
  MASTERPLAN_CAMPUS_BUILDINGS,
  getCampusBuildingGeometry,
  type CampusBuilding3D,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import { cn } from "@/lib/utils"

interface CampusBuildingPickerProps {
  idPrefix: string
  siteKey: CampusSiteKey | null
  onSelect: (nextSiteKey: CampusSiteKey | null, canonicalAddress: string | null) => void
  defaultMapOpen?: boolean
}

const PICKER_OVERVIEW_CAMERA = { cx: 0.54, cy: 0.46, s: 1.32 } as const

/**
 * Детерминированный разнос близких пар пинов (1/9, 5/7, 2/4/8), чтобы в режиме выбора
 * из всех 11 корпусов хитбоксы 44×44px гарантированно не пересекались.
 */
const PICKER_PIN_COORDS: Record<CampusSiteKey, { x: number; y: number }> = {
  "krasina-69": { x: 51.0, y: 37.5 },
  "planetnaya-30k41": { x: 61.5, y: 27.5 },
  "uk-office": { x: 56.5, y: 42.5 },
  "planetnaya-30k3": { x: 67.5, y: 47.0 },
  "planetnaya-30k5": { x: 43.0, y: 48.0 },
  "dzerzhinskogo-1-4k3": { x: 55.5, y: 58.0 },
  "dzerzhinskogo-1-4": { x: 68.5, y: 63.0 },
  "planetnaya-30": { x: 47.0, y: 69.5 },
  "planetnaya-30k2b": { x: 57.5, y: 79.0 },
  "planetnaya-30k8": { x: 42.0, y: 26.0 },
  "planetnaya-30k7": { x: 50.0, y: 13.5 },
}

const ALL_INTERACTIVE = () => true

/**
 * Выбор физического корпуса квартала УК «ЭТРО» из личного кабинета администратора (/admin/properties).
 * Подключена динамическая WAAPI-камера: при выборе корпуса сцена плавно наезжает на здание,
 * пины масштабируются обратно `1/s` и разведены с нулевым пересечением хитбоксов.
 */
export function CampusBuildingPicker({
  idPrefix,
  siteKey,
  onSelect,
  defaultMapOpen = false,
}: CampusBuildingPickerProps) {
  const [mapOpen, setMapOpen] = useState(defaultMapOpen)
  const [hoveredKey, setHoveredKey] = useState<CampusSiteKey | null>(null)
  const [overviewForced, setOverviewForced] = useState(false)

  const selectedGeo = siteKey ? getCampusBuildingGeometry(siteKey) : null
  const hoveredGeo = hoveredKey ? getCampusBuildingGeometry(hoveredKey) : null
  const previewGeo = hoveredGeo ?? selectedGeo

  const handleChoose = useCallback(
    (key: CampusSiteKey | null) => {
      setOverviewForced(false)
      if (!key) {
        onSelect(null, null)
        return
      }
      const geo = getCampusBuildingGeometry(key)
      onSelect(key, geo?.canonicalAddress ?? null)
    },
    [onSelect],
  )

  const getBuildingState = useCallback(
    (b: CampusBuilding3D): BuildingVisualState => {
      if (siteKey === b.siteKey) return "selected"
      if (hoveredKey === b.siteKey) return "hovered"
      if (b.isOffice) return "office"
      return "selectable"
    },
    [hoveredKey, siteKey],
  )

  const isBuildingLifted = useCallback(
    (b: CampusBuilding3D) => siteKey === b.siteKey || hoveredKey === b.siteKey,
    [hoveredKey, siteKey],
  )

  const activeCamera =
    selectedGeo && !overviewForced ? selectedGeo.camera : PICKER_OVERVIEW_CAMERA

  return (
    <div className="space-y-2.5 rounded-xl border border-border/80 bg-surface-1 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={`${idPrefix}-campus-select`} className="text-sm font-medium text-foreground">
          Корпус на 3D-генплане квартала
        </Label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 rounded-full"
          onClick={() => setMapOpen((open) => !open)}
          data-testid={`${idPrefix}-toggle-3d-picker`}
        >
          <MapIcon className="h-4 w-4 text-primary" aria-hidden="true" />
          {mapOpen ? "Скрыть 3D-схему" : "Выбрать на 3D-схеме"}
        </Button>
      </div>

      <select
        id={`${idPrefix}-campus-select`}
        data-testid={`${idPrefix}-campus-select`}
        value={siteKey ?? ""}
        onChange={(e) => {
          const val = e.target.value
          handleChoose(val ? (val as CampusSiteKey) : null)
        }}
        className="h-11 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
      >
        <option value="">Другой адрес (вне 11 корпусов квартала)</option>
        {MASTERPLAN_CAMPUS_BUILDINGS.map((b) => (
          <option key={b.siteKey} value={b.siteKey}>
            №{b.order} · {b.canonicalName} — {b.shortAddress} ({b.floors} эт.)
          </option>
        ))}
      </select>

      {selectedGeo ? (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-primary">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Привязано к 3D-генплану:{" "}
            <strong className="font-semibold">{selectedGeo.canonicalName}</strong> ({selectedGeo.shortAddress}
            {selectedGeo.altAddress ? `, ${selectedGeo.altAddress}` : ""} · {selectedGeo.floors} эт.)
          </span>
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-xs text-warning">
          <Building2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Корпус не выбран — введите адрес вручную, карточка отобразится в списке каталога без пина на 3D-схеме.</span>
        </p>
      )}

      {mapOpen ? (
        <div
          className="overflow-hidden rounded-xl border border-border bg-surface-sunken"
          data-testid={`${idPrefix}-3d-picker-map`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface-2 px-3 py-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-brass" aria-hidden="true" />
              {previewGeo ? (
                <span className="font-medium text-foreground tabular-nums">
                  №{previewGeo.order} · {previewGeo.canonicalName} ({previewGeo.shortAddress})
                </span>
              ) : (
                <span>Нажмите на нужный корпус на 3D-макете (11 корпусов квартала)</span>
              )}
            </span>
            {selectedGeo && !overviewForced ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 rounded-full text-xs"
                onClick={() => setOverviewForced(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Весь квартал
              </Button>
            ) : null}
          </div>

          <CampusMasterplanScene
            mode="interactive"
            compact
            hideLandmarks
            focusedSiteKey={siteKey}
            cameraTarget={activeCamera}
            focusAnchor={[0.5, 0.52]}
            getBuildingState={getBuildingState}
            isBuildingInteractive={ALL_INTERACTIVE}
            isBuildingLifted={isBuildingLifted}
            onBuildingClick={handleChoose}
            onBuildingHover={setHoveredKey}
            onBackgroundClick={selectedGeo && !overviewForced ? () => setOverviewForced(true) : undefined}
            ariaLabel="Выбор корпуса на 3D-генплане квартала УК «ЭТРО»"
            className="aspect-[840/540] max-h-none md:aspect-[840/540]"
          >
            <div className="pointer-events-none absolute inset-0">
              {MASTERPLAN_CAMPUS_BUILDINGS.map((b) => {
                const isSelected = siteKey === b.siteKey
                const isHovered = hoveredKey === b.siteKey
                const coords = PICKER_PIN_COORDS[b.siteKey] ?? {
                  x: b.pinXPercent,
                  y: b.pinYPercent,
                }
                return (
                  <div
                    key={b.siteKey}
                    style={{ left: `${coords.x}%`, top: `${coords.y}%` }}
                    className={cn(
                      "pointer-events-auto absolute",
                      isSelected ? "z-30" : isHovered ? "z-20" : "z-10",
                    )}
                  >
                    <div
                      data-pin-scaler="true"
                      style={{ transform: `scale(${(1 / activeCamera.s).toFixed(4)})` }}
                      className="origin-top-left"
                    >
                      <div className="-translate-x-1/2 -translate-y-1/2">
                        <button
                          type="button"
                          data-masterplan-pin={b.siteKey}
                          aria-pressed={isSelected}
                          aria-label={`Выбрать корпус №${b.order}: ${b.canonicalName}, ${b.shortAddress}`}
                          data-testid={`${idPrefix}-pick-${b.siteKey}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleChoose(b.siteKey)
                          }}
                          onMouseEnter={() => setHoveredKey(b.siteKey)}
                          onMouseLeave={() => setHoveredKey((cur) => (cur === b.siteKey ? null : cur))}
                          className="flex min-h-11 min-w-11 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span
                            className={cn(
                              "flex size-8 items-center justify-center rounded-full border-2 text-[13px] font-semibold tabular-nums shadow-sm transition-[transform,background-color,color,border-color] duration-150",
                              isSelected
                                ? "scale-110 border-brass-light bg-primary text-primary-foreground"
                                : isHovered
                                  ? "scale-105 border-primary bg-primary text-primary-foreground"
                                  : b.isOffice
                                    ? "border-brass bg-surface-3 text-brass"
                                    : "border-primary/70 bg-surface-3 text-foreground",
                            )}
                          >
                            {b.order}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </CampusMasterplanScene>
        </div>
      ) : null}
    </div>
  )
}

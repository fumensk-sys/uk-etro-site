"use client"

import { useState } from "react"
import { Building2, CheckCircle2, Map as MapIcon, MapPin } from "lucide-react"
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

/**
 * Выбор физического корпуса квартала УК «ЭТРО» из личного кабинета администратора (/admin/properties).
 * Позволяет указать корпус через список или кликом прямо по 3D-макету квартала (все 11 зданий OSM).
 */
export function CampusBuildingPicker({
  idPrefix,
  siteKey,
  onSelect,
  defaultMapOpen = false,
}: CampusBuildingPickerProps) {
  const [mapOpen, setMapOpen] = useState(defaultMapOpen)
  const [hoveredKey, setHoveredKey] = useState<CampusSiteKey | null>(null)

  const selectedGeo = siteKey ? getCampusBuildingGeometry(siteKey) : null
  const hoveredGeo = hoveredKey ? getCampusBuildingGeometry(hoveredKey) : null
  const previewGeo = hoveredGeo ?? selectedGeo

  const handleChoose = (key: CampusSiteKey | null) => {
    if (!key) {
      onSelect(null, null)
      return
    }
    const geo = getCampusBuildingGeometry(key)
    onSelect(key, geo?.canonicalAddress ?? null)
  }

  const getBuildingState = (b: CampusBuilding3D): BuildingVisualState => {
    if (siteKey === b.siteKey) return "selected"
    if (hoveredKey === b.siteKey) return "hovered"
    if (b.isOffice) return "office"
    return "selectable"
  }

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
              <MapPin className="h-3.5 w-3.5 text-brass" aria-hidden="true" />
              Нажмите на нужный корпус на 3D-макете (11 корпусов квартала)
            </span>
            {previewGeo ? (
              <span className="font-medium text-foreground tabular-nums">
                №{previewGeo.order} · {previewGeo.canonicalName} ({previewGeo.shortAddress})
              </span>
            ) : null}
          </div>

          <CampusMasterplanScene
            mode="picker"
            compact
            focusedSiteKey={siteKey}
            getBuildingState={getBuildingState}
            isBuildingInteractive={() => true}
            isBuildingLifted={(b) => siteKey === b.siteKey || hoveredKey === b.siteKey}
            onBuildingClick={(key) => handleChoose(key)}
            onBuildingHover={setHoveredKey}
            ariaLabel="Выбор корпуса на 3D-генплане квартала УК «ЭТРО»"
          >
            <div className="pointer-events-none absolute inset-0">
              {MASTERPLAN_CAMPUS_BUILDINGS.map((b) => {
                const isSelected = siteKey === b.siteKey
                const isHovered = hoveredKey === b.siteKey
                return (
                  <div
                    key={b.siteKey}
                    style={{ left: `${b.pinXPercent}%`, top: `${b.pinYPercent}%` }}
                    className={cn(
                      "pointer-events-auto absolute -translate-x-1/2 -translate-y-full",
                      isSelected ? "z-30" : isHovered ? "z-20" : "z-10",
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={`Выбрать корпус №${b.order}: ${b.canonicalName}, ${b.shortAddress}`}
                      data-testid={`${idPrefix}-pick-${b.siteKey}`}
                      onClick={() => handleChoose(b.siteKey)}
                      onMouseEnter={() => setHoveredKey(b.siteKey)}
                      onMouseLeave={() => setHoveredKey((cur) => (cur === b.siteKey ? null : cur))}
                      className="flex min-h-11 min-w-11 flex-col items-center justify-end outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span
                        className={cn(
                          "flex size-6 items-center justify-center rounded-full border-2 text-[11px] font-semibold tabular-nums shadow-sm transition-transform duration-150 sm:size-7 sm:text-xs",
                          isSelected
                            ? "-translate-y-1 scale-110 border-brass-light bg-primary text-primary-foreground"
                            : isHovered
                              ? "-translate-y-0.5 scale-105 border-primary bg-primary text-primary-foreground"
                              : b.isOffice
                                ? "border-brass bg-surface-3 text-brass"
                                : "border-primary/70 bg-surface-3 text-foreground",
                        )}
                      >
                        {b.order}
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "h-2 w-0.5",
                          isSelected ? "bg-brass" : "bg-primary/65",
                        )}
                      />
                    </button>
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

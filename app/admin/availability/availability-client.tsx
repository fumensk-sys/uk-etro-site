"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { CalendarClock, RefreshCw } from "lucide-react"
import {
  AvailabilityDialog,
  PremiseAvailabilityCard,
  fieldSelect,
  type AvailabilityDialogState,
  type AvailabilityItem,
  type AvailabilitySummary,
} from "@/components/availability/availability-shared"
import { HeroStat, SectionHero } from "@/components/mail/section-hero"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Label } from "@/components/ui/label"
import { SlidingTabs, StaggerList } from "@/components/ui/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { DISPLAY_RULE_LABELS, DISPLAY_RULES, type DisplayRule, type InternalState } from "@/lib/premises/availability"
import { cn } from "@/lib/utils"

const STATE_TABS: Array<{ id: "" | InternalState; label: string }> = [
  { id: "", label: "Все" },
  { id: "FREE", label: "Свободно" },
  { id: "SOON", label: "Скоро освободится" },
  { id: "OCCUPIED", label: "Занято" },
  { id: "MAINTENANCE", label: "На ремонте" },
]

export function AvailabilityClient({
  canManage,
  canOpenProperty = canManage,
  focusId,
}: {
  canManage: boolean
  canOpenProperty?: boolean
  focusId: string | null
}) {
  const [items, setItems] = useState<AvailabilityItem[]>([])
  const [summary, setSummary] = useState<AvailabilitySummary | null>(null)
  const [rule, setRule] = useState<DisplayRule>("ALL")
  const [ruleDraft, setRuleDraft] = useState<DisplayRule>("ALL")
  const [loadError, setLoadError] = useState("")
  const [loaded, setLoaded] = useState(false)
  const [notice, setNotice] = useState("")
  const [saved, setSaved] = useState("")
  const [buildingId, setBuildingId] = useState("")
  const [state, setState] = useState<"" | InternalState>("")
  const [hiddenOnly, setHiddenOnly] = useState(false)
  const [dialog, setDialog] = useState<AvailabilityDialogState | null>(null)

  const load = useCallback(async () => {
    const result = await requestJson<{ items?: AvailabilityItem[]; summary?: AvailabilitySummary; rule?: DisplayRule }>("/api/premises/availability")
    setLoaded(true)
    if (!result.ok) {
      setLoadError(result.error || "Не удалось загрузить помещения.")
      return
    }
    const data = result.data
    setLoadError("")
    setItems(data.items ?? [])
    setSummary(data.summary ?? null)
    setRule(data.rule ?? "ALL")
    setRuleDraft(data.rule ?? "ALL")
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- список загружается при открытии
    void load()
  }, [load])

  useEffect(() => {
    if (!focusId || items.length === 0) return
    document.getElementById(`premise-${focusId}`)?.scrollIntoView({ block: "center" })
  }, [focusId, items])

  const buildings = useMemo(() => {
    const map = new Map(items.map((item) => [item.building.id, item.building.name]))
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "ru"))
  }, [items])

  const counts = useMemo(() => {
    const map: Record<string, number> = { "": items.length }
    for (const item of items) map[item.state] = (map[item.state] ?? 0) + 1
    return map
  }, [items])

  const visible = items.filter(
    (item) =>
      (!buildingId || item.building.id === buildingId) &&
      (!state || item.state === state) &&
      (!hiddenOnly || item.visibility === "HIDDEN"),
  )

  function open(next: AvailabilityDialogState) {
    setSaved("")
    setDialog(next)
  }

  async function saveRule() {
    setNotice("")
    const result = await requestJson("/api/premises/display-rule", { method: "PUT", body: { rule: ruleDraft } })
    if (!result.ok) {
      setNotice(result.error)
      return
    }
    setNotice("Правило показа сохранено.")
    await load()
  }

  const filtersActive = Boolean(buildingId || state || hiddenOnly)

  return (
    <div className="space-y-6">
      <SectionHero
        eyebrow="Объекты"
        title="Доступность помещений"
        description="Что видно на сайте и когда помещения освобождаются. Скрытые помещения остаются в учёте и сводке. Окончание договора само по себе помещение не открывает: нужна подтверждённая дата готовности."
      >
        {summary ? (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <HeroStat label="Всего помещений" value={summary.total} />
            <HeroStat label="Свободно" value={summary.free} />
            <HeroStat label="Скоро освободится" value={summary.soon} />
            <HeroStat label="Занято" value={summary.occupied} />
            <HeroStat label="На ремонте" value={summary.maintenance} />
            <HeroStat label="Скрыто с сайта" value={summary.hidden} />
            <HeroStat label="Видно на сайте" value={summary.listed} />
            <HeroStat label="Площадь, кв. м" value={summary.area.toLocaleString("ru-RU")} />
          </dl>
        ) : !loaded ? (
          <Skeleton variant="shimmer" className="h-24 w-full rounded-xl bg-primary-foreground/10" />
        ) : null}
      </SectionHero>

      {loadError ? (
        <div className="space-y-3 rounded-xl border border-destructive/30 bg-card p-4" role="alert">
          <p className="text-sm text-destructive">{loadError}</p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
            <RefreshCw aria-hidden="true" />
            Повторить
          </Button>
        </div>
      ) : null}

      <section className="space-y-3 rounded-2xl border border-border bg-card p-5" aria-labelledby="display-rule-title">
        <h2 id="display-rule-title" className="font-semibold">
          Правило показа на сайте
        </h2>
        {canManage ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              aria-label="Правило показа"
              className={cn(fieldSelect, "sm:max-w-md")}
              value={ruleDraft}
              onChange={(event) => setRuleDraft(event.target.value as DisplayRule)}
            >
              {DISPLAY_RULES.map((value) => (
                <option key={value} value={value}>
                  {DISPLAY_RULE_LABELS[value]}
                </option>
              ))}
            </select>
            <Button type="button" variant="outline" className="min-h-11" disabled={ruleDraft === rule} onClick={() => void saveRule()}>
              Сохранить правило
            </Button>
          </div>
        ) : (
          <p className="text-sm">{DISPLAY_RULE_LABELS[rule]}</p>
        )}
        <p className="text-xs text-muted-foreground">
          «Скрыто с сайта» убирает помещение из выдачи при любом правиле. При правиле «Только выбранные вручную» на сайте только помещения с отметкой «Выбрано для показа». На сайте нет арендатора и условий договора.
        </p>
        {notice ? (
          <p className="text-sm text-muted-foreground" role="status">
            {notice}
          </p>
        ) : null}
      </section>

      <div className="space-y-3">
        <SlidingTabs
          ariaCurrent="true"
          activeId={state}
          onSelect={(id) => setState(id as "" | InternalState)}
          items={STATE_TABS.map((tab) => ({ id: tab.id, label: `${tab.label} (${counts[tab.id] ?? 0})` }))}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,20rem)_auto_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="filter-building">Здание</Label>
            <select id="filter-building" className={fieldSelect} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
              <option value="">Все здания</option>
              {buildings.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" className="size-4" checked={hiddenOnly} onChange={(event) => setHiddenOnly(event.target.checked)} />
            Только скрытые
          </label>
          {filtersActive ? (
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              onClick={() => {
                setBuildingId("")
                setState("")
                setHiddenOnly(false)
              }}
            >
              Сбросить фильтры
            </Button>
          ) : null}
        </div>
      </div>

      {saved ? (
        <p className="rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-sm text-success" role="status">
          {saved}
        </p>
      ) : null}

      {!loaded ? (
        <div className="space-y-3" aria-hidden="true">
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} variant="shimmer" className="h-40 w-full rounded-2xl" />
          ))}
        </div>
      ) : null}

      {loaded && visible.length > 0 ? (
        <StaggerList as="ul" trigger="mount" className="space-y-3">
          {visible.map((item) => (
            <li key={item.id} className="min-w-0">
              <PremiseAvailabilityCard item={item} canManage={canManage} focused={focusId === item.id} onOpen={open} cardLink={canOpenProperty} />
            </li>
          ))}
        </StaggerList>
      ) : null}

      {loaded && visible.length === 0 && !loadError ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarClock aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>Помещений по выбранным условиям нет</EmptyTitle>
            <EmptyDescription>Измените фильтры или сбросьте их, чтобы увидеть все помещения.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}

      {dialog ? (
        <AvailabilityDialog
          dialog={dialog}
          onClose={() => setDialog(null)}
          onSaved={async (message) => {
            setDialog(null)
            setSaved(message)
            await load()
          }}
        />
      ) : null}
    </div>
  )
}

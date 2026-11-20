"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, CalendarClock, RefreshCw } from "lucide-react"
import {
  AvailabilityDialog,
  PremiseAvailabilityCard,
  type AvailabilityDialogState,
  type AvailabilityItem,
} from "@/components/availability/availability-shared"
import { SectionHero } from "@/components/mail/section-hero"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Reveal } from "@/components/ui/motion"
import { Skeleton } from "@/components/ui/skeleton"

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; item: AvailabilityItem | null }

export function PropertyAvailabilityPanel({ id, enabled, canManage }: { id: string; enabled: boolean; canManage: boolean }) {
  const [state, setState] = useState<State>(enabled ? { status: "loading" } : { status: "ready", item: null })
  const [dialog, setDialog] = useState<AvailabilityDialogState | null>(null)
  const [saved, setSaved] = useState("")

  const load = useCallback(async () => {
    if (!enabled) return
    const result = await requestJson<{ items?: AvailabilityItem[] }>("/api/premises/availability")
    setState(
      result.ok
        ? { status: "ready", item: (result.data.items ?? []).find((item) => item.id === id) ?? null }
        : { status: "error", message: result.error || "Не удалось загрузить помещение." },
    )
  }, [enabled, id])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- карточка загружается при открытии
    void load()
  }, [load])

  const item = state.status === "ready" ? state.item : null
  const back = (
    <Button asChild variant="outline" className="min-h-11 border-primary-foreground/30 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground">
      <Link href="/admin/properties">
        <ArrowLeft aria-hidden="true" />
        Все объекты
      </Link>
    </Button>
  )

  return (
    <div className="space-y-6">
      <SectionHero
        eyebrow="Карточка помещения"
        title={item ? `${item.building.name}, помещение ${item.number}` : "Помещение"}
        description={item ? item.building.address : "Доступность помещения: публичная видимость, занятость, плановая дата и готовность."}
        actions={back}
      />

      {state.status === "loading" ? <Skeleton variant="shimmer" className="h-56 w-full rounded-2xl" aria-label="Загрузка помещения" role="status" /> : null}

      {state.status === "error" ? (
        <div className="space-y-3 rounded-xl border border-destructive/30 bg-card p-4" role="alert">
          <p className="text-sm text-destructive">{state.message}</p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
            <RefreshCw aria-hidden="true" />
            Повторить
          </Button>
        </div>
      ) : null}

      {saved ? (
        <p className="rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-sm text-success" role="status">
          {saved}
        </p>
      ) : null}

      {item ? (
        <Reveal trigger="mount">
          <PremiseAvailabilityCard
            item={item}
            canManage={canManage}
            headingLevel={2}
            onOpen={(next) => {
              setSaved("")
              setDialog(next)
            }}
          />
        </Reveal>
      ) : null}

      {state.status === "ready" && !item ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarClock aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{enabled ? "Помещение не найдено в учёте доступности" : "Доступность помещений недоступна"}</EmptyTitle>
            <EmptyDescription>
              {enabled
                ? "Возможно, помещение в архиве. Верните его из архива в разделе «Объекты»."
                : "Модуль доступности выключен или у вас нет прав на этот раздел."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button asChild variant="outline" className="min-h-11">
              <Link href="/admin/properties">К списку объектов</Link>
            </Button>
          </EmptyContent>
        </Empty>
      ) : null}

      <p className="text-sm text-muted-foreground">
        Название, площадь, цену, арендатора и фотографии помещения меняют в разделе{" "}
        <Link href="/admin/properties" className="underline underline-offset-4">
          «Объекты»
        </Link>
        . Общий вид по всем помещениям — в разделе{" "}
        {enabled ? (
          <Link href="/admin/availability" className="underline underline-offset-4">
            «Доступность»
          </Link>
        ) : (
          "«Доступность»"
        )}
        .
      </p>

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

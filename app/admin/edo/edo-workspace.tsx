"use client"

import { useCallback, useEffect, useState } from "react"
import { CheckCircle2, FilePlus2, PlugZap, RefreshCw, ShieldAlert } from "lucide-react"
import { toast } from "sonner"
import { EdoDocumentsPanel } from "@/components/edo/edo-documents-panel"
import { EdoSendDraftDialog } from "@/components/edo/edo-send-draft-dialog"
import { formatEdoDateTime, type EdoStatusPayload } from "@/components/edo/edo-shared"
import { HeroStat, SectionHero } from "@/components/mail/section-hero"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge"

type ConnectionBanner = {
  ok: boolean
  message: string
  latencyMs?: number
}

function modeTone(mode: EdoStatusPayload["config"]["mode"]): StatusTone {
  if (mode === "live") return "success"
  if (mode === "mock") return "info"
  return "neutral"
}

export function EdoWorkspace({ isAdmin }: { isAdmin: boolean }) {
  const [statusData, setStatusData] = useState<EdoStatusPayload | null>(null)
  const [statusLoading, setStatusLoading] = useState(true)
  const [statusError, setStatusError] = useState("")
  const [refreshNonce, setRefreshNonce] = useState(0)

  const [testing, setTesting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [connectionBanner, setConnectionBanner] = useState<ConnectionBanner | null>(null)
  const [draftOpen, setDraftOpen] = useState(false)

  const loadStatus = useCallback(async () => {
    setStatusError("")
    const res = await requestJson<EdoStatusPayload>("/api/edo/status")
    setStatusLoading(false)
    if (!res.ok) {
      setStatusError(res.error || "Не удалось загрузить состояние интеграции СБИС.")
      return
    }
    setStatusData(res.data)
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const res = await requestJson<EdoStatusPayload>("/api/edo/status")
      if (cancelled) return
      setStatusLoading(false)
      if (!res.ok) {
        setStatusError(res.error || "Не удалось загрузить состояние интеграции СБИС.")
        return
      }
      setStatusData(res.data)
    })()
    return () => {
      cancelled = true
    }
  }, [refreshNonce])

  async function handleTestConnection() {
    if (testing) return
    setTesting(true)
    setConnectionBanner(null)
    const res = await requestJson<{ ok: boolean; message: string; latencyMs: number }>("/api/edo/test-connection", {
      method: "POST",
    })
    setTesting(false)
    if (!res.ok) {
      setConnectionBanner({ ok: false, message: res.error })
      toast.error(res.error)
      return
    }
    setConnectionBanner(res.data)
    if (res.data.ok) toast.success(res.data.message)
    else toast.error(res.data.message)
  }

  async function handleSync() {
    if (syncing) return
    setSyncing(true)
    const res = await requestJson<{
      ok: boolean
      result: {
        fetchedCount: number
        createdCount: number
        updatedCount: number
        attachmentsSaved: number
      }
    }>("/api/edo/sync", {
      method: "POST",
      body: {},
    })
    setSyncing(false)
    if (!res.ok) {
      toast.error(res.error)
      await loadStatus()
      return
    }
    const { createdCount, updatedCount, attachmentsSaved } = res.data.result
    toast.success(
      `Синхронизация завершена: новых ${createdCount}, обновлено ${updatedCount}, файлов загружено ${attachmentsSaved}.`,
    )
    setRefreshNonce((n) => n + 1)
  }

  const mode = statusData?.config.mode ?? "disabled"
  const canSync = mode !== "disabled"

  return (
    <div className="space-y-4">
      <SectionHero
        title="ЭДО СБИС"
        description="Входящие и исходящие электронные документы, печатные формы (152-ФЗ) и черновики для подписания КЭП."
        actions={
          <Button
            type="button"
            disabled={!canSync}
            onClick={() => setDraftOpen(true)}
            className="gap-2"
          >
            <FilePlus2 className="size-4" aria-hidden="true" />
            Отправить черновик
          </Button>
        }
      >
        <dl className="grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-4">
          <HeroStat label="Всего документов" value={statusData ? statusData.counts.total : "—"} />
          <HeroStat
            label="Входящие / Исходящие"
            value={statusData ? `${statusData.counts.inbound} / ${statusData.counts.outbound}` : "—"}
          />
          <HeroStat label="Подписано" value={statusData ? statusData.counts.byStatus.SIGNED : "—"} />
          <HeroStat
            label="Без контрагента"
            value={statusData ? statusData.counts.unlinked : "—"}
          />
        </dl>
      </SectionHero>

      {/* Компактная полоса состояния интеграции СБИС */}
      <section aria-labelledby="edo-status-heading" className="rounded-xl border border-border bg-card px-4 py-3 shadow-xs">
        {statusLoading ? (
          <div className="flex items-center gap-3" role="status" aria-busy="true">
            <Skeleton variant="shimmer" className="h-6 w-44 rounded-md" />
            <Skeleton variant="shimmer" className="h-6 w-56 rounded-md" />
          </div>
        ) : statusError ? (
          <div className="flex flex-wrap items-center justify-between gap-3" role="alert">
            <p className="text-sm font-medium text-destructive">{statusError}</p>
            <Button type="button" variant="outline" className="gap-2" onClick={() => setRefreshNonce((n) => n + 1)}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Повторить
            </Button>
          </div>
        ) : statusData ? (
          <div className="space-y-3">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
                <h2 id="edo-status-heading" className="sr-only">
                  Состояние подключения СБИС
                </h2>
                <StatusBadge
                  tone={statusData.syncState.lastStatus === "ERROR" ? "danger" : modeTone(statusData.config.mode)}
                  live={statusData.syncState.lastStatus === "RUNNING"}
                >
                  {statusData.syncState.lastStatus === "ERROR"
                    ? `${statusData.config.modeLabel} · ошибка`
                    : statusData.config.modeLabel}
                </StatusBadge>
                <span className="text-muted-foreground tabular-nums">
                  {statusData.syncState.lastSyncedAt
                    ? `синхронизировано ${formatEdoDateTime(statusData.syncState.lastSyncedAt)}`
                    : "синхронизация ещё не запускалась"}
                  {statusData.config.orgInn
                    ? ` · ИНН ${statusData.config.orgInn}${statusData.config.orgKpp ? ` / КПП ${statusData.config.orgKpp}` : ""}`
                    : ""}
                </span>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {isAdmin ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="gap-2"
                    disabled={testing}
                    onClick={() => void handleTestConnection()}
                  >
                    <PlugZap className="size-4" aria-hidden="true" />
                    {testing ? "Проверяю…" : "Проверить связь"}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  className="gap-2"
                  disabled={!canSync || syncing}
                  onClick={() => void handleSync()}
                >
                  <RefreshCw className={syncing ? "size-4 animate-spin" : "size-4"} aria-hidden="true" />
                  {syncing ? "Синхронизация…" : "Синхронизировать"}
                </Button>
              </div>
            </div>

            {statusData.syncState.lastError ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/5 p-3.5 text-sm text-destructive" role="alert">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium">Последняя ошибка синхронизации</p>
                  <p className="break-words">{statusData.syncState.lastError}</p>
                </div>
              </div>
            ) : null}

            {connectionBanner ? (
              <div
                role={connectionBanner.ok ? "status" : "alert"}
                className={
                  connectionBanner.ok
                    ? "flex items-start gap-2.5 rounded-xl border border-success/30 bg-success/10 p-3.5 text-sm text-success"
                    : "flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/5 p-3.5 text-sm text-destructive"
                }
              >
                {connectionBanner.ok ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                )}
                <p className="min-w-0 break-words tabular-nums">
                  {connectionBanner.message}
                  {typeof connectionBanner.latencyMs === "number" && connectionBanner.latencyMs > 0
                    ? ` (${connectionBanner.latencyMs} мс)`
                    : ""}
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <EdoDocumentsPanel
        scope="admin"
        refreshNonce={refreshNonce}
        onMutated={() => setRefreshNonce((n) => n + 1)}
        onRequestSync={canSync ? () => void handleSync() : undefined}
      />

      <EdoSendDraftDialog
        open={draftOpen}
        onOpenChange={setDraftOpen}
        onCreated={() => setRefreshNonce((n) => n + 1)}
      />
    </div>
  )
}

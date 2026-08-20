"use client"

import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Trash2, Gauge } from "lucide-react"
import { meterTypes, getMeterTypeLabel, getMeterUnit } from "@/lib/labels"

interface Reading {
  id: string
  type: string
  value: number
  consumption: number | null
  readingDate: string
  note: string
  recordedBy: string | null
}

interface MeterReadingsDialogProps {
  premiseId: string | null
  premiseLabel: string
  onClose: () => void
}

function todayInput() {
  const now = new Date()
  const offset = now.getTimezoneOffset()
  return new Date(now.getTime() - offset * 60_000).toISOString().slice(0, 10)
}

/** ТЗ-расширение: журнал показаний счётчиков помещения (ввод/просмотр/удаление). */
export function MeterReadingsDialog({ premiseId, premiseLabel, onClose }: MeterReadingsDialogProps) {
  return (
    <MeterReadingsDialogContent
      key={premiseId ?? "closed"}
      premiseId={premiseId}
      premiseLabel={premiseLabel}
      onClose={onClose}
    />
  )
}

function MeterReadingsDialogContent({ premiseId, premiseLabel, onClose }: MeterReadingsDialogProps) {
  const [readings, setReadings] = useState<Reading[]>([])
  const [isLoading, setIsLoading] = useState(Boolean(premiseId))
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState("")
  const [type, setType] = useState<string>("COLD_WATER")
  const [value, setValue] = useState("")
  const [readingDate, setReadingDate] = useState(todayInput())
  const [note, setNote] = useState("")

  const load = useCallback(async () => {
    if (!premiseId) return
    try {
      setIsLoading(true)
      setError("")
      const response = await fetch(`/api/premises/${premiseId}/meters`, {
        credentials: "include",
        cache: "no-store",
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "Не удалось загрузить показания.")
      setReadings((data.readings ?? []) as Reading[])
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Не удалось загрузить показания.")
    } finally {
      setIsLoading(false)
    }
  }, [premiseId])

  useEffect(() => {
    if (!premiseId) return

    let cancelled = false

    async function loadInitialReadings() {
      try {
        const response = await fetch(`/api/premises/${premiseId}/meters`, {
          credentials: "include",
          cache: "no-store",
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || "Не удалось загрузить показания.")
        if (!cancelled) {
          setReadings((data.readings ?? []) as Reading[])
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Не удалось загрузить показания.")
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void loadInitialReadings()

    return () => {
      cancelled = true
    }
  }, [premiseId])

  const handleAdd = async () => {
    if (!premiseId) return
    if (!value.trim()) {
      setError("Введите показание.")
      return
    }
    try {
      setIsSaving(true)
      setError("")
      const response = await fetch(`/api/premises/${premiseId}/meters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ type, value: Number(value), readingDate, note }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(data.error || "Не удалось сохранить показание.")
        return
      }
      setValue("")
      setNote("")
      await load()
    } catch {
      setError("Не удалось сохранить показание.")
    } finally {
      setIsSaving(false)
    }
  }

  const handleDelete = async (readingId: string) => {
    if (!premiseId) return
    const response = await fetch(`/api/premises/${premiseId}/meters/${readingId}`, {
      method: "DELETE",
      credentials: "include",
    })
    if (response.ok) {
      setReadings((prev) => prev.filter((reading) => reading.id !== readingId))
    } else {
      const data = await response.json().catch(() => ({}))
      setError(data.error || "Не удалось удалить показание.")
    }
  }

  return (
    <Dialog open={premiseId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gauge className="h-5 w-5 text-brass" />
            Показания счётчиков · {premiseLabel}
          </DialogTitle>
          <DialogDescription>
            Внесённые показания видит арендатор помещения — это основа прозрачных расчётов.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        )}

        {/* Форма ввода нового показания */}
        <div className="grid gap-3 rounded-xl border bg-muted/30 p-4 sm:grid-cols-[1.3fr_1fr_1fr_auto]">
          <div className="space-y-1.5">
            <Label className="text-xs">Счётчик</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {meterTypes.map((meterType) => (
                  <SelectItem key={meterType} value={meterType}>
                    {getMeterTypeLabel(meterType)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Показание ({getMeterUnit(type)})</Label>
            <Input
              type="number"
              min="0"
              step="0.001"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Дата</Label>
            <Input type="date" value={readingDate} onChange={(e) => setReadingDate(e.target.value)} />
          </div>
          <div className="flex items-end">
            <Button className="w-full" onClick={() => void handleAdd()} disabled={isSaving}>
              {isSaving ? "…" : "Добавить"}
            </Button>
          </div>
          <div className="space-y-1.5 sm:col-span-4">
            <Label className="text-xs">Примечание</Label>
            <Input
              placeholder="Необязательно — напр. «поверка», «снято при осмотре»"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>

        {isLoading ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Загрузка…</p>
        ) : readings.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Показаний пока нет — внесите первое выше.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Дата</TableHead>
                <TableHead>Счётчик</TableHead>
                <TableHead className="text-right">Показание</TableHead>
                <TableHead className="text-right">Расход</TableHead>
                <TableHead>Внёс</TableHead>
                <TableHead className="w-[44px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {readings.map((reading) => (
                <TableRow key={reading.id}>
                  <TableCell>{new Date(reading.readingDate).toLocaleDateString("ru-RU")}</TableCell>
                  <TableCell>{getMeterTypeLabel(reading.type)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {reading.value.toLocaleString("ru-RU")} {getMeterUnit(reading.type)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {reading.consumption !== null
                      ? `+${reading.consumption.toLocaleString("ru-RU")}`
                      : "—"}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{reading.recordedBy ?? "—"}</TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-destructive"
                      onClick={() => void handleDelete(reading.id)}
                      aria-label="Удалить показание"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  )
}

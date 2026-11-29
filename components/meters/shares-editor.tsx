"use client"

import { CircleAlert, CircleCheck, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { sharesProblem, sharesTotal, type ShareRow } from "./format"
import { selectClass } from "./modal"

/** Доли общего прибора по помещениям с живой проверкой суммы: должно быть ровно 100%. */
export function SharesEditor({
  idPrefix,
  premises,
  rows,
  onChange,
}: {
  idPrefix: string
  premises: Array<{ id: string; number: string }>
  rows: ShareRow[]
  onChange: (rows: ShareRow[]) => void
}) {
  const total = sharesTotal(rows)
  const problem = sharesProblem(rows)
  const filled = rows.some((row) => row.premiseId || row.percent.trim())
  const update = (index: number, patch: Partial<ShareRow>) =>
    onChange(rows.map((row, position) => (position === index ? { ...row, ...patch } : row)))

  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {rows.map((row, index) => (
          <li key={index} className="grid grid-cols-[minmax(0,1fr)_6.5rem_auto] items-end gap-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${idPrefix}-premise-${index}`}>Помещение</Label>
              <select
                id={`${idPrefix}-premise-${index}`}
                className={selectClass}
                value={row.premiseId}
                onChange={(event) => update(index, { premiseId: event.target.value })}
              >
                <option value="">Выберите</option>
                {premises.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.number}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-percent-${index}`}>Доля, %</Label>
              <Input
                id={`${idPrefix}-percent-${index}`}
                inputMode="decimal"
                className="h-11 w-full min-w-0 tabular-nums"
                value={row.percent}
                onChange={(event) => update(index, { percent: event.target.value })}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              className="size-11"
              aria-label={`Убрать строку ${index + 1}`}
              onClick={() => onChange(rows.filter((_, position) => position !== index))}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="outline" size="lg" onClick={() => onChange([...rows, { premiseId: "", percent: "" }])}>
          <Plus aria-hidden="true" />
          Добавить помещение
        </Button>
        <p
          role="status"
          className={cn(
            "flex items-center gap-1.5 text-sm font-medium tabular-nums",
            !filled ? "text-muted-foreground" : problem ? "text-destructive" : "text-success",
          )}
        >
          {filled ? problem ? <CircleAlert className="size-4" aria-hidden="true" /> : <CircleCheck className="size-4" aria-hidden="true" /> : null}
          Итого: {total}%
        </p>
      </div>
      {filled && problem ? (
        <p className="text-sm text-destructive" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  )
}

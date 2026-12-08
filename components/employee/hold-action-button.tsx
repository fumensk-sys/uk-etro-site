"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { HOLD_CONFIRM_MS, holdProgressRatio } from "@/lib/employee/pwa-guards"
import { cn } from "@/lib/utils"

type HoldActionButtonProps = {
  children: React.ReactNode
  onConfirm: () => void
  /**
   * Если true, короткий клик указателем не подтверждает действие, а просит удерживать 600 мс;
   * активация с клавиатуры (Enter/Space) открывает доступный диалог подтверждения.
   * Если false, удержание 600 мс заполняет прогресс и вызывает onConfirm, а обычный клик также
   * открывает следующий шаг (например, шторку «Завершить», которая сама является подтверждением).
   */
  strictHold?: boolean
  durationMs?: number
  disabled?: boolean
  variant?: React.ComponentProps<typeof Button>["variant"]
  className?: string
  confirmDialogTitle?: string
  confirmDialogDescription?: string
  confirmDialogLabel?: string
  holdHint?: string
  "data-testid"?: string
  "aria-describedby"?: string
}

/**
 * Кнопка с удержанием 600 мс и визуальным прогрессом для необратимых действий («Завершить» / «Отказаться»).
 * Для пользователей клавиатуры и скринридеров (Enter / Space) при strictHold открывает диалог подтверждения.
 */
export function HoldActionButton({
  children,
  onConfirm,
  strictHold = false,
  durationMs = HOLD_CONFIRM_MS,
  disabled = false,
  variant = "default",
  className,
  confirmDialogTitle = "Подтвердите действие",
  confirmDialogDescription = "Это действие нельзя отменить после отправки.",
  confirmDialogLabel = "Подтвердить",
  holdHint = "Удерживайте кнопку 0,6 с для подтверждения",
  "data-testid": testId,
  "aria-describedby": ariaDescribedBy,
}: HoldActionButtonProps) {
  const [progress, setProgress] = useState(0)
  const [holding, setHolding] = useState(false)
  const [shortTapHint, setShortTapHint] = useState(false)
  const [kbConfirmOpen, setKbConfirmOpen] = useState(false)

  const startedAtRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)
  const completedHoldRef = useRef(false)

  const cancelHold = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    startedAtRef.current = null
    setHolding(false)
    setProgress(0)
  }, [])

  useEffect(() => cancelHold, [cancelHold])

  const startHold = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (disabled) return
      if (event.pointerType === "mouse" && event.button !== 0) return
      completedHoldRef.current = false
      setShortTapHint(false)
      startedAtRef.current = performance.now()
      setHolding(true)

      const tick = (now: number) => {
        if (startedAtRef.current === null) return
        const ratio = holdProgressRatio(now - startedAtRef.current, durationMs)
        setProgress(ratio)
        if (ratio >= 1) {
          completedHoldRef.current = true
          cancelHold()
          onConfirm()
          return
        }
        rafRef.current = window.requestAnimationFrame(tick)
      }
      rafRef.current = window.requestAnimationFrame(tick)
    },
    [cancelHold, disabled, durationMs, onConfirm],
  )

  const stopHold = useCallback(() => {
    if (startedAtRef.current !== null && !completedHoldRef.current && strictHold) {
      setShortTapHint(true)
    }
    cancelHold()
  }, [cancelHold, strictHold])

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled) return
      if (completedHoldRef.current) {
        completedHoldRef.current = false
        event.preventDefault()
        return
      }
      // Активация с клавиатуры (Enter / Space) или скринридера даёт detail === 0.
      const keyboardActivation = event.detail === 0
      if (strictHold) {
        event.preventDefault()
        if (keyboardActivation) {
          setKbConfirmOpen(true)
        } else {
          setShortTapHint(true)
        }
        return
      }
      onConfirm()
    },
    [disabled, onConfirm, strictHold],
  )

  return (
    <div className="space-y-1.5">
      <Button
        type="button"
        variant={variant}
        disabled={disabled}
        data-testid={testId}
        data-hold-ms={durationMs}
        data-holding={holding ? "true" : undefined}
        aria-describedby={ariaDescribedBy}
        className={cn("relative overflow-hidden select-none", className)}
        onPointerDown={startHold}
        onPointerUp={stopHold}
        onPointerLeave={cancelHold}
        onPointerCancel={cancelHold}
        onClick={handleClick}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 bg-primary-foreground/25 transition-none"
          style={{ width: `${Math.round(progress * 100)}%` }}
        />
        <span className="relative z-10 inline-flex items-center justify-center gap-2">{children}</span>
      </Button>
      {shortTapHint && strictHold ? (
        <p role="status" className="text-center text-xs font-medium text-warning">
          {holdHint}
        </p>
      ) : null}

      {strictHold ? (
        <Dialog open={kbConfirmOpen} onOpenChange={setKbConfirmOpen}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>{confirmDialogTitle}</DialogTitle>
              <DialogDescription>{confirmDialogDescription}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setKbConfirmOpen(false)}>
                Отмена
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="min-h-11"
                data-testid="hold-keyboard-confirm"
                onClick={() => {
                  setKbConfirmOpen(false)
                  onConfirm()
                }}
              >
                {confirmDialogLabel}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  )
}

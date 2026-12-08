"use client"

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react"
import { Eraser } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export type SignaturePadHandle = { toBlob: () => Promise<Blob | null>; clear: () => void }

const INK = "#1c2430"

// Белый холст и перо; масштаб — по плотности пикселей холста.
function blank(canvas: HTMLCanvasElement | null) {
  const context = canvas?.getContext("2d")
  if (!canvas || !context) return
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  const ratio = canvas.width / Math.max(1, canvas.clientWidth)
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.lineWidth = 2.5
  context.lineCap = "round"
  context.lineJoin = "round"
  context.strokeStyle = INK
}

type Props = {
  onChange: (signed: boolean) => void
  label: string
  /** Холст не принимает штрихи: например, пока не указано, за кого подпись. */
  disabled?: boolean
  hint?: string
}

/**
 * Подпись пальцем (ТЗ 3.2.5, сценарий приёмки 3). Белый фон и тёмные чернила при любой теме: подпись
 * сохраняется картинкой PNG и так же выглядит в отчёте. onChange(true) — после каждого штриха (рисунок
 * изменился), onChange(false) — холст очищен.
 */
export const SignaturePad = forwardRef<SignaturePadHandle, Props>(function SignaturePad({ onChange, label, disabled = false, hint }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const stroked = useRef(false)
  const signed = useRef(false)
  const last = useRef<{ x: number; y: number } | null>(null)

  function clear() {
    blank(canvasRef.current)
    signed.current = false
    onChange(false)
  }

  // Размер холста в пикселях экрана: на телефоне с плотным экраном линия остаётся чёткой.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ratio = Math.min(window.devicePixelRatio || 1, 3)
    canvas.width = Math.round(canvas.clientWidth * ratio)
    canvas.height = Math.round(canvas.clientHeight * ratio)
    blank(canvas)
  }, [])

  useImperativeHandle(ref, () => ({
    toBlob: () =>
      new Promise((resolve) => {
        const canvas = canvasRef.current
        if (!canvas || !signed.current) return resolve(null)
        canvas.toBlob((blob) => resolve(blob), "image/png")
      }),
    clear,
  }))

  function point(event: React.PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  // Конец штриха: рисунок изменился, загруженная раньше подпись больше ему не соответствует.
  function finish() {
    drawing.current = false
    last.current = null
    if (!stroked.current) return
    stroked.current = false
    signed.current = true
    onChange(true)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span id="signature-label" className="text-sm font-medium">
          {label}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-9 gap-1.5 px-2"
          onClick={clear}
        >
          <Eraser className="h-4 w-4" aria-hidden />
          Очистить
        </Button>
      </div>
      <canvas
        ref={canvasRef}
        role="img"
        aria-labelledby="signature-label"
        data-testid="signature-pad"
        className={cn("h-40 w-full touch-none rounded-xl border border-border bg-[#fffefb]", disabled && "cursor-not-allowed opacity-50")}
        onPointerDown={(event) => {
          if (disabled) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drawing.current = true
          last.current = point(event)
          const context = event.currentTarget.getContext("2d")
          if (context && last.current) {
            context.beginPath()
            context.arc(last.current.x, last.current.y, 1.2, 0, Math.PI * 2)
            context.fillStyle = INK
            context.fill()
          }
        }}
        onPointerMove={(event) => {
          if (!drawing.current || !last.current) return
          const context = event.currentTarget.getContext("2d")
          if (!context) return
          const next = point(event)
          context.beginPath()
          context.moveTo(last.current.x, last.current.y)
          context.lineTo(next.x, next.y)
          context.stroke()
          last.current = next
          stroked.current = true
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
      />
      <p className="text-xs text-muted-foreground">{hint ?? "Принимающий расписывается пальцем на экране."}</p>
    </div>
  )
})

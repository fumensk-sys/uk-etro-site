"use client"

import { WifiOff } from "lucide-react"
import { useOnline } from "./use-online"

export function OfflineBanner() {
  const online = useOnline()
  if (online) return null
  return (
    <div
      role="status"
      data-testid="offline-banner"
      className="sticky top-0 z-50 flex items-start gap-2 bg-destructive px-4 py-2.5 text-sm text-destructive-foreground"
    >
      <WifiOff className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
      <span>Нет связи. Данные на экране могут быть устаревшими, действия недоступны до восстановления сети.</span>
    </div>
  )
}

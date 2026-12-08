"use client"

import { useEffect } from "react"
import { CloudUpload } from "lucide-react"
import { StatusBadge } from "@/components/ui/status-badge"
import { hydratePendingUploads, useTotalPendingUploads } from "./upload-store"

/** Компактная плашка в шапке кабинета мастера: показывает, сколько фото в очереди IndexedDB ждёт отправки. */
export function PendingUploadsBadge({ className }: { className?: string }) {
  const count = useTotalPendingUploads()

  useEffect(() => {
    void hydratePendingUploads()
  }, [])

  if (count <= 0) return null

  return (
    <StatusBadge
      tone="warning"
      icon={CloudUpload}
      label={`Ждёт отправки: ${count}`}
      data-testid="pending-uploads-badge"
      className={className}
    />
  )
}

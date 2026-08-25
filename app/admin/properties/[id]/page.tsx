"use client"

import { useParams } from "next/navigation"
import AdminPropertiesPage from "../page"

export default function AdminPropertyEditorPage() {
  const params = useParams<{ id: string }>()
  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">Карточка {params.id}</p>
      <AdminPropertiesPage />
    </div>
  )
}

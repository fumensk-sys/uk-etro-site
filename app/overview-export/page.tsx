import { Suspense } from "react"
import { OverviewExportClient } from "./overview-export-client"

interface OverviewExportPageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

function firstValue(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0]
  return value
}

export default async function OverviewExportPage({ searchParams }: OverviewExportPageProps) {
  const params = (await searchParams) ?? {}
  const role = firstValue(params.role) ?? "tenant"
  const nextPath = firstValue(params.next) ?? "/dashboard"

  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">Подготовка кабинета для экспорта...</div>}>
      <OverviewExportClient role={role} nextPath={nextPath} />
    </Suspense>
  )
}

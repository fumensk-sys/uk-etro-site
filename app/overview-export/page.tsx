import { Suspense } from "react"
import { notFound } from "next/navigation"
import { OverviewExportClient } from "./overview-export-client"

interface OverviewExportPageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

function firstValue(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0]
  return value
}

export default async function OverviewExportPage({ searchParams }: OverviewExportPageProps) {
  // Служебная страница для экспорта скриншотов: автологинится под demo-учётками,
  // поэтому в продакшен-сборке намеренно отдаёт 404.
  if (process.env.NODE_ENV === "production") {
    notFound()
  }

  const params = (await searchParams) ?? {}
  const role = firstValue(params.role) ?? "tenant"
  const nextPath = firstValue(params.next) ?? "/dashboard"

  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">Подготовка кабинета для экспорта...</div>}>
      <OverviewExportClient role={role} nextPath={nextPath} />
    </Suspense>
  )
}

import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** Общий скелетон сводных страниц кабинетов (задержка показа 300 мс против мигания). */
export function DashboardPageSkeleton({ className }: { className?: string } = {}) {
  return (
    <div
      className={cn("skeleton-delayed space-y-8", className)}
      role="status"
      aria-busy="true"
      aria-label="Загрузка раздела"
    >
      <div className="space-y-2.5">
        <Skeleton variant="shimmer" className="h-9 w-64 max-w-full" />
        <Skeleton variant="shimmer" className="h-4 w-96 max-w-full" />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} variant="shimmer" className="h-28 rounded-2xl" />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Skeleton variant="shimmer" className="h-72 rounded-2xl" />
        <Skeleton variant="shimmer" className="h-72 rounded-2xl" />
      </div>
    </div>
  )
}

/** Скелетон строк списка внутри клиентских страниц (без шапки). */
export function ListRowsSkeleton({
  rows = 5,
  rowClassName = "h-20 rounded-xl",
  label = "Загрузка списка",
}: {
  rows?: number
  rowClassName?: string
  label?: string
} = {}) {
  return (
    <div className="skeleton-delayed space-y-3" role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} variant="shimmer" className={cn("w-full", rowClassName)} />
      ))}
    </div>
  )
}

/** Скелетон стандартного раздела-списка (заголовок + панель фильтров + строки). */
export function ListPageSkeleton({
  rows = 5,
  label = "Загрузка раздела",
}: {
  rows?: number
  label?: string
} = {}) {
  return (
    <div className="skeleton-delayed space-y-6" role="status" aria-busy="true" aria-label={label}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-2">
          <Skeleton variant="shimmer" className="h-8 w-56 max-w-full" />
          <Skeleton variant="shimmer" className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton variant="shimmer" className="h-10 w-40 rounded-full" />
      </div>

      <Skeleton variant="shimmer" className="h-12 w-full rounded-xl" />

      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, index) => (
          <Skeleton key={index} variant="shimmer" className="h-20 w-full rounded-xl" />
        ))}
      </div>
    </div>
  )
}

/** Скелетон доски заявок (канбан / таблица). */
export function KanbanPageSkeleton() {
  return (
    <div
      className="skeleton-delayed space-y-6 p-4 sm:p-6 lg:p-8"
      role="status"
      aria-busy="true"
      aria-label="Загрузка заявок"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-2">
          <Skeleton variant="shimmer" className="h-8 w-40" />
          <Skeleton variant="shimmer" className="h-4 w-64 max-w-full" />
        </div>
        <div className="flex gap-2">
          <Skeleton variant="shimmer" className="h-10 w-40 rounded-full" />
          <Skeleton variant="shimmer" className="h-10 w-20 rounded-full" />
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <Skeleton variant="shimmer" className="h-10 min-w-[220px] flex-1 rounded-lg" />
        <Skeleton variant="shimmer" className="h-10 w-44 rounded-lg" />
        <Skeleton variant="shimmer" className="h-10 w-44 rounded-lg" />
      </div>

      <KanbanBoardSkeleton />
    </div>
  )
}

/** Скелетон колонок канбана внутри страницы заявок. */
export function KanbanBoardSkeleton() {
  return (
    <div
      className="skeleton-delayed grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-5"
      role="status"
      aria-busy="true"
      aria-label="Загрузка доски заявок"
    >
      {Array.from({ length: 5 }).map((_, col) => (
        <div key={col} className={cn("space-y-3", col > 0 && "hidden md:block", col > 2 && "md:hidden xl:block")}>
          <Skeleton variant="shimmer" className="h-6 w-28" />
          <div className="space-y-3 rounded-2xl bg-muted/40 p-2">
            <Skeleton variant="shimmer" className="h-40 w-full rounded-xl" />
            <Skeleton variant="shimmer" className="h-36 w-full rounded-xl" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** Скелетон отчётов (фильтры + 4 метрики + 3 графика + таблица). */
export function ReportPageSkeleton() {
  return (
    <div className="skeleton-delayed space-y-6" role="status" aria-busy="true" aria-label="Загрузка отчётов">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-2">
          <Skeleton variant="shimmer" className="h-8 w-64" />
          <Skeleton variant="shimmer" className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton variant="shimmer" className="h-10 w-44 rounded-full" />
      </div>

      <Skeleton variant="shimmer" className="h-32 w-full rounded-2xl" />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} variant="shimmer" className="h-28 rounded-2xl" />
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <Skeleton key={index} variant="shimmer" className="h-72 rounded-2xl" />
        ))}
      </div>

      <Skeleton variant="shimmer" className="h-64 w-full rounded-2xl" />
    </div>
  )
}

/** Скелетон разделов с тёмным hero и рабочими карточками (приборы, начисления, почта, платные работы). */
export function HeroSplitSkeleton({ label = "Загрузка раздела" }: { label?: string } = {}) {
  return (
    <div className="skeleton-delayed space-y-6" role="status" aria-busy="true" aria-label={label}>
      <Skeleton variant="shimmer" className="h-48 w-full rounded-2xl" />
      <div className="flex flex-wrap gap-2">
        <Skeleton variant="shimmer" className="h-10 w-32 rounded-full" />
        <Skeleton variant="shimmer" className="h-10 w-36 rounded-full" />
        <Skeleton variant="shimmer" className="h-10 w-32 rounded-full" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton variant="shimmer" className="h-56 rounded-2xl" />
        <Skeleton variant="shimmer" className="h-56 rounded-2xl" />
      </div>
    </div>
  )
}

/** Скелетон кабинета мастера (/employee и /employee/team). */
export function EmployeeTasksSkeleton() {
  return (
    <div className="skeleton-delayed space-y-4 px-4 py-4" role="status" aria-busy="true" aria-label="Загрузка заданий">
      <div className="flex items-center gap-3 border-b border-border pb-3">
        <Skeleton variant="shimmer" className="size-9 rounded-full" />
        <div className="space-y-1.5">
          <Skeleton variant="shimmer" className="h-5 w-36" />
          <Skeleton variant="shimmer" className="h-3.5 w-28" />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Skeleton variant="shimmer" className="h-20 rounded-xl" />
        <Skeleton variant="shimmer" className="h-20 rounded-xl" />
        <Skeleton variant="shimmer" className="h-20 rounded-xl" />
      </div>

      <Skeleton variant="shimmer" className="h-11 w-full rounded-xl" />

      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} variant="shimmer" className="h-32 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  )
}

/** Скелетон карточки задания мастера (/employee/tasks/[id]). */
export function EmployeeTaskDetailSkeleton() {
  return (
    <div className="skeleton-delayed space-y-4 px-4 py-4" role="status" aria-busy="true" aria-label="Загрузка задания">
      <Skeleton variant="shimmer" className="h-10 w-36 rounded-full" />
      <Skeleton variant="shimmer" className="h-44 w-full rounded-2xl" />
      <Skeleton variant="shimmer" className="h-36 w-full rounded-2xl" />
      <Skeleton variant="shimmer" className="h-14 w-full rounded-full" />
    </div>
  )
}

import { Skeleton } from "@/components/ui/skeleton"

/** Общий скелетон страниц кабинетов: заголовок, стат-карточки, два блока контента. */
export function DashboardPageSkeleton() {
  return (
    <div className="space-y-8 p-8">
      <div className="space-y-2.5">
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} className="h-32 rounded-xl" />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Skeleton className="h-80 rounded-xl" />
        <Skeleton className="h-80 rounded-xl" />
      </div>
    </div>
  )
}

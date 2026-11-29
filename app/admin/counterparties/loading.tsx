import { Skeleton } from "@/components/ui/skeleton"

export default function CounterpartiesLoading() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Загрузка реестра контрагентов">
      <Skeleton variant="shimmer" className="h-36 w-full rounded-2xl" />
      <Skeleton variant="shimmer" className="h-11 w-64 rounded-full" />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} variant="shimmer" className="h-32 rounded-xl" />
        ))}
      </div>
    </div>
  )
}

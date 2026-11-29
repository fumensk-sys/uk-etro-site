import { Skeleton } from "@/components/ui/skeleton"

export default function CounterpartyLoading() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Загрузка карточки контрагента">
      <Skeleton variant="shimmer" className="h-44 w-full rounded-2xl" />
      <Skeleton variant="shimmer" className="h-11 w-2/3 rounded-full" />
      <Skeleton variant="shimmer" className="h-64 w-full rounded-xl" />
    </div>
  )
}

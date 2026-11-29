import { Skeleton } from "@/components/ui/skeleton"

export default function ConnectorLoading() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Загрузка состояния почтового шлюза">
      <Skeleton variant="shimmer" className="h-40 w-full rounded-2xl" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Skeleton variant="shimmer" className="h-40 rounded-xl" />
        <Skeleton variant="shimmer" className="h-40 rounded-xl" />
      </div>
      <Skeleton variant="shimmer" className="h-48 w-full rounded-xl" />
    </div>
  )
}

import { Skeleton } from "@/components/ui/skeleton"

export default function AvailabilityLoading() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Загрузка доступности помещений">
      <Skeleton variant="shimmer" className="h-56 w-full rounded-2xl" />
      <Skeleton variant="shimmer" className="h-32 w-full rounded-2xl" />
      <Skeleton variant="shimmer" className="h-11 w-2/3 rounded-full" />
      <Skeleton variant="shimmer" className="h-40 w-full rounded-2xl" />
    </div>
  )
}

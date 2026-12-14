import { Skeleton } from "@/components/ui/skeleton"

export default function AdminEdoLoading() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Загрузка раздела ЭДО СБИС">
      <Skeleton variant="shimmer" className="h-44 w-full rounded-2xl" />
      <Skeleton variant="shimmer" className="h-32 w-full rounded-2xl" />
      <Skeleton variant="shimmer" className="h-28 w-full rounded-2xl" />
      <div className="space-y-3">
        <Skeleton variant="shimmer" className="h-16 w-full rounded-xl" />
        <Skeleton variant="shimmer" className="h-16 w-full rounded-xl" />
        <Skeleton variant="shimmer" className="h-16 w-full rounded-xl" />
      </div>
    </div>
  )
}

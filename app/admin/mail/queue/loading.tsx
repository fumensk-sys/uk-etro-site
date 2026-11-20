import { Skeleton } from "@/components/ui/skeleton"

export default function MailQueueLoading() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Загрузка очереди разбора">
      <Skeleton variant="shimmer" className="h-36 w-full rounded-2xl" />
      <div className="space-y-3">
        <Skeleton variant="shimmer" className="h-11 w-2/3 rounded-full" />
        <Skeleton variant="shimmer" className="h-32 w-full rounded-xl" />
        <Skeleton variant="shimmer" className="h-24 w-full rounded-xl" />
        <Skeleton variant="shimmer" className="h-24 w-full rounded-xl" />
      </div>
    </div>
  )
}

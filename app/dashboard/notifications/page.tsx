import { FeaturePlaceholder } from "@/components/stage1/feature-placeholder"
import { NotificationFeed } from "@/components/notifications/notification-feed"
import { getCapability } from "@/lib/capabilities"

export const dynamic = "force-dynamic"

export const metadata = {
  robots: { index: false, follow: false },
}

export default function NotificationsPage() {
  if (!getCapability("notifications").enabled) {
    return (
      <FeaturePlaceholder
        title="Уведомления"
        description="Раздел следующего этапа. Уведомления недоступны."
      />
    )
  }
  return <NotificationFeed />
}

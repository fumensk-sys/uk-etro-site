import { FeaturePlaceholder } from "@/components/stage1/feature-placeholder"
import { NotificationFeed } from "@/components/notifications/notification-feed"
import { getCapability } from "@/lib/capabilities"

export const dynamic = "force-dynamic"

export const metadata = {
  robots: { index: false, follow: false },
}

/** Лента сотрудников УК: администратор, руководитель подразделения, договорной отдел, исполнитель. */
export default function StaffNotificationsPage() {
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

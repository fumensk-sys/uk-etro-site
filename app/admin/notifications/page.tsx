import { FeaturePlaceholder } from "@/components/stage1/feature-placeholder"
import { NotificationFeed } from "@/components/notifications/notification-feed"
import { notificationRulesHref } from "@/components/notifications/rules-link"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"

export const dynamic = "force-dynamic"

export const metadata = {
  robots: { index: false, follow: false },
}

/** Лента сотрудников УК: администратор, руководитель подразделения, договорной отдел, исполнитель. */
export default async function StaffNotificationsPage() {
  if (!getCapability("notifications").enabled) {
    return (
      <FeaturePlaceholder
        title="Уведомления"
        description="Раздел следующего этапа. Уведомления недоступны."
      />
    )
  }
  // Администратору — вход в редактор правил прямо из ленты.
  const currentUser = await getCurrentUserFromCookies()
  return <NotificationFeed rulesHref={notificationRulesHref(currentUser?.role)} />
}

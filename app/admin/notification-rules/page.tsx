import { FeaturePlaceholder } from "@/components/stage1/feature-placeholder"
import { EmailOutboxLog } from "@/components/notifications/email-outbox-log"
import { NotificationRulesEditor } from "@/components/notifications/rules-editor"
import { getCapability } from "@/lib/capabilities"

export const dynamic = "force-dynamic"

export const metadata = {
  robots: { index: false, follow: false },
}

export default function NotificationRulesPage() {
  if (!getCapability("notifications").enabled) {
    return (
      <FeaturePlaceholder
        title="Правила уведомлений"
        description="Раздел следующего этапа. Правила уведомлений недоступны."
      />
    )
  }
  return (
    <div className="space-y-10">
      <NotificationRulesEditor settingsHref={getCapability("adminSettings").enabled ? "/admin/settings" : undefined} />
      <EmailOutboxLog />
    </div>
  )
}

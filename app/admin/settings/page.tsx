import { FeaturePlaceholder } from "@/components/stage1/feature-placeholder"
import { ProtocolSettings } from "@/components/settings/protocol-settings-form"
import { getCapability } from "@/lib/capabilities"

export const dynamic = "force-dynamic"

export const metadata = {
  robots: { index: false, follow: false },
}

/** Протокол настройки (ТЗ 1.3): флаг `adminSettings`; роль ADMIN проверяет proxy и API. */
export default function AdminSettingsPage() {
  if (!getCapability("adminSettings").enabled) {
    return (
      <FeaturePlaceholder
        title="Настройки"
        description="Раздел следующего этапа. Настройки недоступны."
      />
    )
  }
  return <ProtocolSettings />
}

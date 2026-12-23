import { ProtocolSettings } from "@/components/settings/protocol-settings-form"
import { getCapability } from "@/lib/capabilities"

export const dynamic = "force-dynamic"

export const metadata = {
  robots: { index: false, follow: false },
}

/** Протокол настройки (ТЗ 1.3): доступ только ADMIN, правило поверхности — lib/surface/modules/platform.ts. */
export default function AdminSettingsPage() {
  return <ProtocolSettings mailEnabled={getCapability("mail").enabled} />
}

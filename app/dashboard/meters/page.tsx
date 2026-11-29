import { FeaturePlaceholder } from "@/components/stage1/feature-placeholder"
import { getCapability } from "@/lib/capabilities"
import { TenantMetersClient } from "./tenant-meters-client"

export const metadata = {
  robots: { index: false, follow: false },
}

// Флаг читается при запросе, а не при сборке.
export const dynamic = "force-dynamic"

/** Счётчики арендатора (ТЗ 3.5.1): приборы своих помещений и передача показаний. Без флага — заглушка этапа 1. */
export default function TenantMetersPage() {
  if (!getCapability("meters").enabled) {
    return <FeaturePlaceholder title="Счётчики" description="Раздел следующего этапа. Показания недоступны." />
  }
  return <TenantMetersClient />
}

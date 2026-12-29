import type { Metadata } from "next"
import { Suspense } from "react"
import { PropertiesClient } from "./properties-client"
import { getCapability } from "@/lib/capabilities"
import { getCatalog } from "@/lib/catalog"

export const revalidate = 120

export const metadata: Metadata = {
  title: "Помещения в аренду",
  description:
    "Каталог коммерческих помещений ООО «УК ЭТРО»: офисы, склады и торговые площади на Планетной, 30 в Новосибирске. Актуальные статусы, площади и цены.",
}

export default async function PropertiesPage() {
  const properties = await getCatalog()

  return (
    <Suspense>
      <PropertiesClient properties={properties} showSoon={getCapability("premiseAvailability").enabled} />
    </Suspense>
  )
}

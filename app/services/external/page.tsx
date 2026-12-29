import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { ServicesShowcase } from "@/components/services/showcase"
import { getCapability } from "@/lib/capabilities"
import { listPublicOffers } from "@/lib/services/production"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Услуги за пределами территории",
  description: "Уборка, охрана, Интернет и инженерное обслуживание на объектах заказчика за пределами территории ООО «УК ЭТРО».",
}

export default async function ExternalServicesPage() {
  if (!getCapability("services").enabled) notFound()
  const offers = await listPublicOffers("EXTERNAL")

  return (
    <ServicesShowcase
      scope="EXTERNAL"
      eyebrow="Услуги на вашем объекте"
      title="Услуги за пределами территории"
      lead="Выполняем работы и на объектах вне нашей территории. Укажите адрес объекта и опишите задачу — договор аренды для этого не нужен."
      breadcrumb={[
        { label: "Главная", href: "/" },
        { label: "Услуги", href: "/services" },
        { label: "За пределами территории" },
      ]}
      offers={offers}
      inquiriesEnabled={getCapability("inquiries").enabled}
      crossLink={{ href: "/services", label: "Услуги на территории УК" }}
    />
  )
}

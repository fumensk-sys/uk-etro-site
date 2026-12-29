import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { ServicesShowcase } from "@/components/services/showcase"
import { getCapability } from "@/lib/capabilities"
import { listPublicOffers } from "@/lib/services/production"

// Витрина читает включённые услуги из базы при каждом запросе: администратор их правит.
export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Услуги",
  description: "Уборка, охрана, Интернет и инженерное обслуживание на объектах ООО «УК ЭТРО». Форма заказа услуги.",
}

export default async function ServicesPage() {
  if (!getCapability("services").enabled) notFound()
  const offers = await listPublicOffers("TERRITORY")

  return (
    <ServicesShowcase
      scope="TERRITORY"
      eyebrow="Услуги УК"
      title="Услуги для арендаторов и гостей наших объектов"
      lead="Уборка, охрана, Интернет и инженерное обслуживание на территории ООО «УК ЭТРО». Выберите услугу или опишите задачу — ответственный специалист свяжется с вами."
      breadcrumb={[{ label: "Главная", href: "/" }, { label: "Услуги" }]}
      offers={offers}
      inquiriesEnabled={getCapability("inquiries").enabled}
      crossLink={{ href: "/services/external", label: "Услуги за пределами территории" }}
    />
  )
}

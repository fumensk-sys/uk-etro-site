import Image from "next/image"
import { siteConfig } from "@/lib/site-config"

export function HomeHeroIntro() {
  return (
    <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
      {siteConfig.legalName} сдаёт и обслуживает офисные, складские и торговые помещения по
      адресу {siteConfig.address}. Вопросы по аренде принимаем по телефону и через форму
      обратной связи.
    </p>
  )
}

export function HomeHeroImage() {
  return (
    <Image
      src={siteConfig.heroImage}
      alt={siteConfig.heroImageAlt}
      fill
      priority
      sizes="(max-width: 1024px) 100vw, 50vw"
      className="object-cover"
    />
  )
}

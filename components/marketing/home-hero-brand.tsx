import { siteConfig } from "@/lib/site-config"

export function HomeHeroIntro() {
  return (
    <p className="home-hero-lead mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
      Деловой квартал на Планетной, 30: офисы, торговые и складские помещения напрямую от{" "}
      {siteConfig.legalName} — без комиссии, с собственной службой эксплуатации.
    </p>
  )
}

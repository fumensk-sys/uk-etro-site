"use client"

import Link from "next/link"
import { usePublicFeatures, type PublicFeatures } from "./public-features"

const baseSections = [
  { href: "/properties", label: "Объекты в аренду" },
  { href: "/about", label: "О компании" },
  { href: "/contacts", label: "Контакты" },
  { href: "/login", label: "Личный кабинет" },
]

/** «Услуги» появляются в подвале вместе с витриной (флаг services). */
export function getFooterSections(features: PublicFeatures) {
  if (!features.services) return baseSections
  return [baseSections[0], { href: "/services", label: "Услуги" }, ...baseSections.slice(1)]
}

export function FooterNav() {
  const sections = getFooterSections(usePublicFeatures())
  return (
    <nav className="mt-3.5 flex flex-col items-start gap-2 text-sm">
      {sections.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="link-underline inline-flex min-h-8 w-fit items-center text-primary-foreground/80 transition-colors hover:text-primary-foreground"
        >
          {item.label}
        </Link>
      ))}
    </nav>
  )
}

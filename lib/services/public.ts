import { SERVICE_CATEGORY_LABELS, SERVICE_SCOPE_LABELS, type ServiceCategoryValue } from "@/lib/inquiries/labels"
import { SERVICE_CATEGORY_DESCRIPTIONS, SHOWCASE_CATEGORIES, formatServicePrice } from "./labels"
import type { ServiceOfferData } from "./validation"

/** Карточка услуги для публичных страниц: без служебных полей и порядка сортировки. */
export type PublicServiceOffer = {
  id: string
  slug: string
  title: string
  summary: string
  description: string
  territory: string
  conditions: string
  category: ServiceCategoryValue
  categoryLabel: string
  scope: ServiceOfferData["scope"]
  scopeLabel: string
  priceLabel: string
}

export function toPublicOffer(offer: ServiceOfferData & { id: string }): PublicServiceOffer {
  return {
    id: offer.id,
    slug: offer.slug,
    title: offer.title,
    summary: offer.summary,
    description: offer.description,
    territory: offer.territory,
    conditions: offer.conditions,
    category: offer.category,
    categoryLabel: SERVICE_CATEGORY_LABELS[offer.category],
    scope: offer.scope,
    scopeLabel: SERVICE_SCOPE_LABELS[offer.scope],
    priceLabel: formatServicePrice(offer),
  }
}

export type ShowcaseSection = {
  category: ServiceCategoryValue
  label: string
  description: string
  offers: PublicServiceOffer[]
}

/**
 * Разделы витрины в порядке ТЗ 3.1.1. Четыре основных раздела показываются всегда
 * (без услуг — с отметкой «по запросу»), «Другая услуга» — только если в ней есть услуги.
 */
export function showcaseSections(offers: PublicServiceOffer[]): ShowcaseSection[] {
  const categories: ServiceCategoryValue[] = [...SHOWCASE_CATEGORIES, "OTHER"]
  return categories
    .map((category) => ({
      category,
      label: SERVICE_CATEGORY_LABELS[category],
      description: SERVICE_CATEGORY_DESCRIPTIONS[category],
      offers: offers.filter((offer) => offer.category === category),
    }))
    .filter((section) => section.category !== "OTHER" || section.offers.length > 0)
}

export type ServiceChoice = { value: string; label: string }

/**
 * Пункты выбора услуги в форме: конкретные услуги витрины и направления целиком
 * (для задач, которых нет в списке). Значение — "offer:<id>" или "category:<код>".
 */
export function serviceChoices(offers: PublicServiceOffer[]): { offers: ServiceChoice[]; categories: ServiceChoice[] } {
  const categories: ServiceCategoryValue[] = [...SHOWCASE_CATEGORIES, "OTHER"]
  return {
    offers: offers.map((offer) => ({ value: `offer:${offer.id}`, label: offer.title })),
    categories: categories.map((category) => ({
      value: `category:${category}`,
      label: SERVICE_CATEGORY_LABELS[category],
    })),
  }
}

/** Абзацы текста, введённого администратором: пустая строка разделяет абзацы. */
export function paragraphs(value: string): string[] {
  return value
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
}

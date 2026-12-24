"use client"

import { memo, useCallback } from "react"
import Link from "next/link"
import Image from "next/image"
import { MapPin, ArrowUpRight } from "lucide-react"
import { BuildingPortrait } from "@/components/marketing/building-portrait"
import { EngineeringSpecs } from "@/components/marketing/engineering-specs"
import { SharedViewTransition } from "@/components/marketing/view-transition"
import { toViewTransitionName } from "@/lib/view-transition-name"
import { InteractiveCard } from "@/components/ui/motion"
import { StatusBadge as UiStatusBadge, type StatusKey } from "@/components/ui/status-badge"
import type { CampusSiteKey } from "@/lib/campus-masterplan-geometry"
import {
  filterCleanStorefrontPhotos,
  formatShortPremiseAddress,
  resolveCampusSiteKey,
} from "@/lib/catalog-engineering"
import { cn } from "@/lib/utils"
import { formatPrice } from "@/lib/plural"
import { propertyStatusBadgeLabel } from "@/lib/property-status"
import type { Property } from "@/lib/types"

interface PropertyCardProps {
  property: Property
  variant?: "grid" | "list"
  priority?: boolean
  /** Включает якоря View Transitions (выключать в «Похожих помещениях», чтобы имена были уникальны) */
  enableViewTransition?: boolean
  onHoverSite?: (siteKey: CampusSiteKey | null) => void
}

const PROPERTY_STATUS_KEYS: Record<Property["status"], StatusKey> = {
  free: "premise_free",
  soon: "premise_soon",
  occupied: "premise_occupied",
  maintenance: "premise_maintenance",
}

/** Плашка состояния: свободно зелёным, скоро освободится — терракотом с датой, занято — графитом. */
export function StatusBadge({
  property,
  className,
}: {
  property: Pick<Property, "status" | "availableFrom">
  className?: string
}) {
  return (
    <UiStatusBadge
      status={PROPERTY_STATUS_KEYS[property.status]}
      data-testid="property-status"
      className={cn("px-3 py-1.5 text-[13px] shadow-sm", className)}
    >
      <span className="min-w-0 truncate tabular-nums">{propertyStatusBadgeLabel(property)}</span>
    </UiStatusBadge>
  )
}

function pricePerSqm(price: number, area: number): string | null {
  if (!Number.isFinite(price) || !Number.isFinite(area) || area <= 0 || price <= 0) return null
  return `${formatPrice(Math.round(price / area))} ₽/м²`
}

export const PropertyCard = memo(function PropertyCard({
  property,
  variant = "grid",
  priority = false,
  enableViewTransition = false,
  onHoverSite,
}: PropertyCardProps) {
  const cleanImages = filterCleanStorefrontPhotos(property.images)
  const cover = cleanImages[0] ?? null
  const siteKey = resolveCampusSiteKey(property)
  const shortAddress = formatShortPremiseAddress(property.address, property.premiseNumber)
  const hasPrice = Number.isFinite(property.price) && property.price > 0
  const sqmRate = pricePerSqm(property.price, property.area)
  const isMuted = property.status === "occupied" || property.status === "maintenance"
  const photoVtName = toViewTransitionName("premise-photo", property.id)
  const titleVtName = toViewTransitionName("premise-title", property.id)
  const frame =
    "property-card-host group relative block overflow-hidden rounded-2xl border border-border bg-card shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"

  const handleMouseEnter = useCallback(() => {
    onHoverSite?.(siteKey)
  }, [onHoverSite, siteKey])

  const handleMouseLeave = useCallback(() => {
    onHoverSite?.(null)
  }, [onHoverSite])

  const hoverProps = onHoverSite
    ? {
        onMouseEnter: handleMouseEnter,
        onMouseLeave: handleMouseLeave,
      }
    : {}

  const renderMedia = (sizes: string, aspectClass: string) => {
    const mediaBox = (
      <div
        className={cn(
          "photo-print-frame relative overflow-hidden bg-surface-sunken",
          aspectClass,
        )}
      >
        {cover ? (
          <Image
            src={cover}
            alt={property.title}
            fill
            priority={priority}
            loading={priority ? undefined : "lazy"}
            fetchPriority={priority ? "high" : undefined}
            decoding="async"
            sizes={sizes}
            className={cn(
              "object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]",
              isMuted ? "saturate-[0.58] opacity-90" : "saturate-[0.9] contrast-[0.99]",
            )}
          />
        ) : (
          <BuildingPortrait
            siteKey={siteKey}
            title={property.title}
            priority={priority}
            aspectClassName="h-full w-full"
            className={cn(isMuted && "saturate-[0.65] opacity-90")}
          />
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-foreground/30 via-foreground/10 to-transparent"
        />
        <div className="absolute left-3.5 top-3.5 max-w-[calc(100%-1.75rem)]">
          <StatusBadge property={property} />
        </div>
      </div>
    )
    return enableViewTransition ? (
      <SharedViewTransition name={photoVtName}>{mediaBox}</SharedViewTransition>
    ) : (
      mediaBox
    )
  }

  const renderTitle = () => {
    const heading = (
      <h3 className="w-fit max-w-full text-lg font-semibold leading-snug text-foreground transition-colors group-hover:text-primary">
        {property.title}
      </h3>
    )
    return enableViewTransition ? (
      <SharedViewTransition name={titleVtName}>{heading}</SharedViewTransition>
    ) : (
      heading
    )
  }

  if (variant === "list") {
    return (
      <InteractiveCard asChild>
        <Link href={`/properties/${property.id}`} className={frame} {...hoverProps}>
          <article className="grid @[560px]:grid-cols-[280px_1fr]">
            {renderMedia(
              "(max-width: 640px) 100vw, 280px",
              "aspect-[4/3] @[560px]:aspect-auto @[560px]:min-h-[220px]",
            )}

            <div className="flex min-w-0 flex-col justify-between gap-4 p-5 sm:p-6">
              <div>
                {renderTitle()}
                <p className="mt-1.5 flex items-start gap-1.5 text-sm text-muted-foreground">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                  <span className="min-w-0 break-words">{shortAddress}</span>
                </p>
                {property.description ? (
                  <p className="mt-2.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                    {property.description}
                  </p>
                ) : null}
              </div>

              <EngineeringSpecs property={property} variant="card" />

              <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border/70 pt-3.5">
                <div className="tabular-nums">
                  {hasPrice ? (
                    <p className="font-sans text-2xl font-semibold leading-none tracking-tight text-foreground">
                      {formatPrice(property.price)} ₽
                      <span className="ml-1.5 text-sm font-normal text-muted-foreground">/ мес</span>
                    </p>
                  ) : (
                    <p className="font-sans text-lg font-semibold leading-tight text-foreground">
                      Ставка по запросу
                    </p>
                  )}
                  {sqmRate ? (
                    <p className="mt-1.5 text-sm text-muted-foreground">{sqmRate} в месяц</p>
                  ) : null}
                </div>
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground transition-[background-color,color] duration-200 group-hover:bg-primary group-hover:text-primary-foreground">
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
            </div>
          </article>
        </Link>
      </InteractiveCard>
    )
  }

  return (
    <InteractiveCard asChild>
      <Link
        href={`/properties/${property.id}`}
        className={cn(frame, "property-card-subgrid h-full")}
        {...hoverProps}
      >
        <article className="property-card-inner flex h-full flex-col">
          {renderMedia("(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw", "aspect-[4/3]")}

          <div className="property-card-body flex flex-1 flex-col gap-4 p-5">
            <div className="min-w-0">
              {renderTitle()}
              <p className="mt-1.5 flex items-start gap-1.5 text-sm text-muted-foreground">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                <span className="min-w-0 break-words">{shortAddress}</span>
              </p>
            </div>

            <EngineeringSpecs property={property} variant="card" />

            <div className="mt-auto flex items-end justify-between gap-3 border-t border-border/70 pt-3.5">
              <div className="tabular-nums">
                {hasPrice ? (
                  <p className="font-sans text-2xl font-semibold leading-none tracking-tight text-foreground">
                    {formatPrice(property.price)} ₽
                    <span className="ml-1.5 text-sm font-normal text-muted-foreground">/ мес</span>
                  </p>
                ) : (
                  <p className="font-sans text-lg font-semibold leading-tight text-foreground">
                    Ставка по запросу
                  </p>
                )}
                {sqmRate ? (
                  <p className="mt-1.5 text-sm text-muted-foreground">{sqmRate} в месяц</p>
                ) : null}
              </div>
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground transition-[background-color,color] duration-200 group-hover:bg-primary group-hover:text-primary-foreground">
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
          </div>
        </article>
      </Link>
    </InteractiveCard>
  )
})

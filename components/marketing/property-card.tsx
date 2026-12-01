import Link from "next/link"
import { floorLabel, formatArea } from "@/lib/format-ru"
import Image from "next/image"
import { MapPin, Maximize, Building, ArrowUpRight, Hourglass, Wrench } from "lucide-react"
import { InteractiveCard } from "@/components/ui/motion"
import { cn } from "@/lib/utils"
import { formatPrice } from "@/lib/plural"
import { PROPERTY_STATUS_BADGE, PROPERTY_STATUS_CONFIG, propertyStatusBadgeLabel } from "@/lib/property-status"
import type { Property } from "@/lib/types"

interface PropertyCardProps {
  property: Property
  variant?: "grid" | "list"
  priority?: boolean
}

/** Плашка состояния: «Скоро освободится с 01.12.2026» терракотом, свободно зелёным, занято графитом. */
export function StatusBadge({ property, className }: { property: Pick<Property, "status" | "availableFrom">; className?: string }) {
  const config = PROPERTY_STATUS_CONFIG[property.status]
  const badge = PROPERTY_STATUS_BADGE[property.status]
  return (
    <span
      data-testid="property-status"
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold shadow-sm ring-1 ring-black/5",
        badge.pill,
        className,
      )}
    >
      {property.status === "soon" ? (
        <Hourglass className="size-3.5 shrink-0" aria-hidden="true" />
      ) : property.status === "maintenance" ? (
        <Wrench className="size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <span className={cn("size-1.5 shrink-0 rounded-full", config.dot)} aria-hidden="true" />
      )}
      <span className="min-w-0 truncate tabular-nums">{propertyStatusBadgeLabel(property)}</span>
    </span>
  )
}

export function PropertyCard({ property, variant = "grid", priority = false }: PropertyCardProps) {
  const cover = property.images[0] ?? "/placeholder.svg"
  const stripe = PROPERTY_STATUS_BADGE[property.status].stripe
  const frame =
    "group relative block overflow-hidden rounded-2xl border border-border bg-card outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 before:absolute before:inset-y-0 before:left-0 before:z-10 before:w-1.5"

  if (variant === "list") {
    return (
      <InteractiveCard asChild>
        <Link href={`/properties/${property.id}`} className={cn(frame, stripe)}>
          <article className="grid sm:grid-cols-[260px_1fr]">
            <div className="relative aspect-[4/3] overflow-hidden bg-muted sm:aspect-auto sm:min-h-[200px]">
              <Image
                src={cover}
                alt={property.title}
                fill
                sizes="(max-width: 640px) 100vw, 260px"
                className="object-cover transition-transform duration-[600ms] ease-out group-hover:scale-[1.04]"
              />
              <div className="absolute left-4 top-3 max-w-[calc(100%-2rem)]">
                <StatusBadge property={property} />
              </div>
            </div>

            <div className="flex flex-col justify-between gap-4 p-6">
              <div>
                <h3 className="text-lg font-semibold leading-snug transition-colors group-hover:text-primary">{property.title}</h3>
                <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                  <MapPin className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                  {property.address}
                </p>
                <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-muted-foreground">{property.description}</p>
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border/70 pt-4">
                <div className="flex items-center gap-4 text-sm text-muted-foreground tabular-nums">
                  <span className="flex items-center gap-1.5">
                    <Maximize className="h-4 w-4" aria-hidden="true" />
                    {formatArea(property.area)}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Building className="h-4 w-4" aria-hidden="true" />
                    {floorLabel(property.floor)}
                  </span>
                </div>
                <p className="font-display text-2xl tabular-nums text-foreground">
                  {formatPrice(property.price)} ₽<span className="ml-1 font-sans text-xs text-muted-foreground">/ мес</span>
                </p>
              </div>
            </div>
          </article>
        </Link>
      </InteractiveCard>
    )
  }

  return (
    <InteractiveCard asChild>
      <Link href={`/properties/${property.id}`} className={cn(frame, stripe, "h-full")}>
        <article className="flex h-full flex-col">
          <div className="relative aspect-[4/3] overflow-hidden bg-muted">
            <Image
              src={cover}
              alt={property.title}
              fill
              priority={priority}
              sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
              className="object-cover transition-transform duration-[600ms] ease-out group-hover:scale-[1.04]"
            />
            <div className="absolute left-4 top-3 max-w-[calc(100%-2rem)]">
              <StatusBadge property={property} />
            </div>
          </div>

          <div className="flex flex-1 flex-col p-6">
            <h3 className="line-clamp-2 text-lg font-semibold leading-snug transition-colors group-hover:text-primary">{property.title}</h3>
            <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
              <MapPin className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
              <span className="truncate">{property.address}</span>
            </p>

            <div className="mb-5 mt-4 flex items-center gap-4 text-sm text-muted-foreground tabular-nums">
              <span className="flex items-center gap-1.5">
                <Maximize className="h-4 w-4" aria-hidden="true" />
                {formatArea(property.area)}
              </span>
              <span className="flex items-center gap-1.5">
                <Building className="h-4 w-4" aria-hidden="true" />
                {floorLabel(property.floor)}
              </span>
            </div>

            <div className="mt-auto flex items-end justify-between gap-3 border-t border-border/70 pt-4">
              <p className="font-display text-2xl tabular-nums text-foreground">
                {formatPrice(property.price)} ₽<span className="ml-1 font-sans text-xs text-muted-foreground">/ мес</span>
              </p>
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground transition-colors duration-300 group-hover:bg-primary group-hover:text-primary-foreground">
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
          </div>
        </article>
      </Link>
    </InteractiveCard>
  )
}

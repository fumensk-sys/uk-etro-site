import Link from "next/link"
import Image from "next/image"
import { MapPin, ArrowUpRight } from "lucide-react"
import { EngineeringSpecs } from "@/components/marketing/engineering-specs"
import { InteractiveCard } from "@/components/ui/motion"
import { StatusBadge as UiStatusBadge, type StatusKey } from "@/components/ui/status-badge"
import { formatShortPremiseAddress } from "@/lib/catalog-engineering"
import { cn } from "@/lib/utils"
import { formatPrice } from "@/lib/plural"
import { propertyStatusBadgeLabel } from "@/lib/property-status"
import type { Property } from "@/lib/types"

interface PropertyCardProps {
  property: Property
  variant?: "grid" | "list"
  priority?: boolean
}

const PROPERTY_STATUS_KEYS: Record<Property["status"], StatusKey> = {
  free: "premise_free",
  soon: "premise_soon",
  occupied: "premise_occupied",
  maintenance: "premise_maintenance",
}

/** Плашка состояния: свободно зелёным, скоро освободится — терракотом с датой, занято — графитом. */
export function StatusBadge({ property, className }: { property: Pick<Property, "status" | "availableFrom">; className?: string }) {
  return (
    <UiStatusBadge
      status={PROPERTY_STATUS_KEYS[property.status]}
      data-testid="property-status"
      className={cn("px-3 py-1.5 shadow-sm", className)}
    >
      <span className="min-w-0 truncate tabular-nums">{propertyStatusBadgeLabel(property)}</span>
    </UiStatusBadge>
  )
}

function pricePerSqm(price: number, area: number): string | null {
  if (!Number.isFinite(price) || !Number.isFinite(area) || area <= 0 || price <= 0) return null
  return `${formatPrice(Math.round(price / area))} ₽/м²`
}

export function PropertyCard({ property, variant = "grid", priority = false }: PropertyCardProps) {
  const cover = property.images[0] ?? "/placeholder.svg"
  const shortAddress = formatShortPremiseAddress(property.address, property.premiseNumber)
  const sqmRate = pricePerSqm(property.price, property.area)
  const frame =
    "property-card-host group relative block overflow-hidden rounded-2xl border border-border bg-card shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"

  if (variant === "list") {
    return (
      <InteractiveCard asChild>
        <Link href={`/properties/${property.id}`} className={frame}>
          <article className="grid @[560px]:grid-cols-[280px_1fr]">
            <div className="relative aspect-[4/3] overflow-hidden bg-muted @[560px]:aspect-auto @[560px]:min-h-[220px]">
              <Image
                src={cover}
                alt={property.title}
                fill
                sizes="(max-width: 640px) 100vw, 280px"
                className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
              />
              <div className="absolute left-3.5 top-3.5 max-w-[calc(100%-1.75rem)]">
                <StatusBadge property={property} />
              </div>
            </div>

            <div className="flex min-w-0 flex-col justify-between gap-4 p-5 sm:p-6">
              <div>
                <h3 className="text-lg font-semibold leading-snug text-foreground transition-colors group-hover:text-primary">
                  {property.title}
                </h3>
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
                  <p className="font-display text-2xl leading-none text-foreground">
                    {formatPrice(property.price)} ₽
                    <span className="ml-1 font-sans text-xs text-muted-foreground">/ мес</span>
                  </p>
                  {sqmRate ? (
                    <p className="mt-1 text-xs text-muted-foreground">{sqmRate} в месяц</p>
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
      <Link href={`/properties/${property.id}`} className={cn(frame, "property-card-subgrid h-full")}>
        <article className="property-card-inner flex h-full flex-col">
          <div className="relative aspect-[4/3] overflow-hidden bg-muted">
            <Image
              src={cover}
              alt={property.title}
              fill
              priority={priority}
              sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
              className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
            />
            <div className="absolute left-3.5 top-3.5 max-w-[calc(100%-1.75rem)]">
              <StatusBadge property={property} />
            </div>
          </div>

          <div className="property-card-body flex flex-1 flex-col gap-4 p-5">
            <div className="min-w-0">
              <h3 className="text-lg font-semibold leading-snug text-foreground transition-colors group-hover:text-primary">
                {property.title}
              </h3>
              <p className="mt-1.5 flex items-start gap-1.5 text-sm text-muted-foreground">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                <span className="min-w-0 break-words">{shortAddress}</span>
              </p>
            </div>

            <EngineeringSpecs property={property} variant="card" />

            <div className="mt-auto flex items-end justify-between gap-3 border-t border-border/70 pt-3.5">
              <div className="tabular-nums">
                <p className="font-display text-2xl leading-none text-foreground">
                  {formatPrice(property.price)} ₽
                  <span className="ml-1 font-sans text-xs text-muted-foreground">/ мес</span>
                </p>
                {sqmRate ? (
                  <p className="mt-1 text-xs text-muted-foreground">{sqmRate} в месяц</p>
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

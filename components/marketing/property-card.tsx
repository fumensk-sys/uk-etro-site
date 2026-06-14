import Link from "next/link"
import Image from "next/image"
import { MapPin, Maximize, Building, ArrowUpRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatPrice } from "@/lib/plural"
import type { Property } from "@/lib/types"

interface PropertyCardProps {
  property: Property
  variant?: "grid" | "list"
  priority?: boolean
}

const statusConfig = {
  free: { label: "Свободно", dot: "bg-success" },
  occupied: { label: "Занято", dot: "bg-muted-foreground" },
  maintenance: { label: "На ремонте", dot: "bg-warning" },
}

function StatusBadge({ status }: { status: Property["status"] }) {
  const config = statusConfig[status]
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-card/95 px-3 py-1.5 text-xs font-medium text-foreground shadow-sm backdrop-blur-sm">
      <span className={cn("h-1.5 w-1.5 rounded-full", config.dot)} />
      {config.label}
    </span>
  )
}

export function PropertyCard({ property, variant = "grid", priority = false }: PropertyCardProps) {
  const cover = property.images[0] ?? "/placeholder.svg"

  if (variant === "list") {
    return (
      <Link href={`/properties/${property.id}`} className="group block">
        <article className="grid overflow-hidden rounded-3xl bg-card ring-1 ring-border transition-all duration-300 hover:shadow-[var(--shadow-lg)] hover:ring-primary/30 sm:grid-cols-[260px_1fr]">
          <div className="relative aspect-[4/3] overflow-hidden bg-muted sm:aspect-auto sm:min-h-[200px]">
            <Image
              src={cover}
              alt={property.title}
              fill
              sizes="(max-width: 640px) 100vw, 260px"
              className="object-cover transition-transform duration-[600ms] ease-out group-hover:scale-[1.05]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-foreground/15 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
            <div className="absolute left-3 top-3">
              <StatusBadge status={property.status} />
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 p-6">
            <div>
              <h3 className="text-lg font-semibold leading-snug transition-colors group-hover:text-primary">
                {property.title}
              </h3>
              <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                <MapPin className="h-4 w-4 shrink-0 text-brass" />
                {property.address}
              </p>
              <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                {property.description}
              </p>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border/70 pt-4">
              <div className="flex items-center gap-4 text-sm text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Maximize className="h-4 w-4" />
                  {property.area} м²
                </span>
                <span className="flex items-center gap-1.5">
                  <Building className="h-4 w-4" />
                  {property.floor} этаж
                </span>
              </div>
              <p className="font-display text-2xl text-foreground">
                {formatPrice(property.price)} ₽
                <span className="ml-1 font-sans text-xs text-muted-foreground">/ мес</span>
              </p>
            </div>
          </div>
        </article>
      </Link>
    )
  }

  return (
    <Link href={`/properties/${property.id}`} className="group block h-full">
      <article className="flex h-full flex-col overflow-hidden rounded-3xl bg-card ring-1 ring-border transition-all duration-300 hover:-translate-y-1.5 hover:shadow-[var(--shadow-lg)] hover:ring-primary/30">
        <div className="relative aspect-[4/3] overflow-hidden bg-muted">
          <Image
            src={cover}
            alt={property.title}
            fill
            priority={priority}
            sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
            className="object-cover transition-transform duration-[600ms] ease-out group-hover:scale-[1.05]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-foreground/20 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
          <div className="absolute left-3 top-3">
            <StatusBadge status={property.status} />
          </div>
        </div>

        <div className="flex flex-1 flex-col p-6">
          <h3 className="line-clamp-2 text-lg font-semibold leading-snug transition-colors group-hover:text-primary">
            {property.title}
          </h3>
          <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin className="h-4 w-4 shrink-0 text-brass" />
            <span className="truncate">{property.address}</span>
          </p>

          <div className="mb-5 mt-4 flex items-center gap-4 text-sm text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Maximize className="h-4 w-4" />
              {property.area} м²
            </span>
            <span className="flex items-center gap-1.5">
              <Building className="h-4 w-4" />
              {property.floor} этаж
            </span>
          </div>

          <div className="mt-auto flex items-end justify-between gap-3 border-t border-border/70 pt-4">
            <p className="font-display text-2xl text-foreground">
              {formatPrice(property.price)} ₽
              <span className="ml-1 font-sans text-xs text-muted-foreground">/ мес</span>
            </p>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground transition-all duration-300 group-hover:bg-primary group-hover:text-primary-foreground">
              <ArrowUpRight className="h-4 w-4" />
            </span>
          </div>
        </div>
      </article>
    </Link>
  )
}

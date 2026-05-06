import Link from "next/link"
import { MapPin, Maximize, Building, ArrowRight } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import type { Property } from "@/lib/types"

interface PropertyCardProps {
  property: Property
}

const statusConfig = {
  free: { label: "Свободно", variant: "default" as const },
  occupied: { label: "Занято", variant: "secondary" as const },
  maintenance: { label: "На ремонте", variant: "outline" as const },
}

export function PropertyCard({ property }: PropertyCardProps) {
  const status = statusConfig[property.status]
  const galleryImages =
    property.images.length > 0 ? property.images : ["/placeholder.svg?height=300&width=400"]

  return (
    <Link href={`/properties/${property.id}`} className="group block h-full">
      <Card className="overflow-hidden transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl">
        <div className="relative aspect-[4/3] overflow-hidden bg-muted">
          <img
            src={galleryImages[0]}
            alt={property.title}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
          <div className="absolute left-3 top-3">
            <Badge variant={status.variant}>{status.label}</Badge>
          </div>
          <div className="absolute inset-0 flex items-end justify-center bg-gradient-to-t from-black/65 via-black/25 to-transparent p-4 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
            <div className="rounded-full border border-white/30 bg-white/15 px-4 py-2 text-sm font-medium text-white backdrop-blur-sm">
              Подробнее →
            </div>
          </div>
        </div>

        {galleryImages.length > 1 && (
          <div className="border-b bg-background/80 px-4 py-3">
            <div className="flex gap-2 overflow-x-auto pb-1">
              {galleryImages.map((image, index) => (
                <div
                  key={`${property.id}-${image}-${index}`}
                  className="relative h-16 w-24 shrink-0 overflow-hidden rounded-lg border bg-muted"
                >
                  <img
                    src={image}
                    alt={`${property.title} - фото ${index + 1}`}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        <CardContent className="p-5">
          <div className="space-y-3">
            <h3 className="line-clamp-2 text-lg font-semibold leading-tight transition-colors group-hover:text-primary">
              {property.title}
            </h3>
            <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <MapPin className="h-4 w-4 shrink-0" />
              <span className="truncate">{property.address}</span>
            </div>
            <div className="flex items-center gap-4 text-sm text-muted-foreground">
              <div className="flex items-center gap-1.5">
                <Maximize className="h-4 w-4" />
                <span>{property.area} м²</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Building className="h-4 w-4" />
                <span>{property.floor} этаж</span>
              </div>
            </div>
            <div className="flex items-end justify-between border-t pt-2">
              <div>
                <p className="text-2xl font-bold">{property.price.toLocaleString("ru-RU")} ₽</p>
                <p className="text-xs text-muted-foreground">в месяц</p>
              </div>
              <div className="flex items-center gap-1 text-sm font-medium text-primary">
                Подробнее
                <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </Link>
  )
}

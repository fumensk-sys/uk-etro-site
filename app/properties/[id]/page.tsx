import Link from "next/link"
import { notFound } from "next/navigation"
import { MapPin, Maximize, Building, Check, Phone, Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb } from "@/components/Breadcrumb"
import { mockProperties, mockRequests } from "@/lib/mock-data"

const statusConfig = {
  free: { label: "Свободно", variant: "default" as const },
  occupied: { label: "Занято", variant: "secondary" as const },
  maintenance: { label: "На ремонте", variant: "outline" as const },
}

interface PropertyDetailPageProps {
  params: Promise<{ id: string }>
}

export default async function PropertyDetailPage({ params }: PropertyDetailPageProps) {
  const { id } = await params
  const property = mockProperties.find((item) => item.id === id)

  if (!property) {
    notFound()
  }

  const status = statusConfig[property.status]
  const interestCount = mockRequests.filter(
    (request) => request.propertyId === property.id && request.status !== "done",
  ).length

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main className="flex-1">
        <div className="border-b">
          <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
            <Breadcrumb
              items={[
                { label: "Главная", href: "/" },
                { label: "Помещения", href: "/properties" },
                { label: property.title },
              ]}
            />
          </div>
        </div>

        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="lg:grid lg:grid-cols-3 lg:items-start lg:gap-8">
            <div className="lg:col-span-2">
              <div className="relative aspect-[16/10] overflow-hidden rounded-xl bg-muted">
                <img
                  src={property.images[0] || "/placeholder.svg?height=600&width=900"}
                  alt={property.title}
                  className="h-full w-full object-cover"
                />
                <div className="absolute left-4 top-4">
                  <Badge variant={status.variant} className="text-sm">
                    {status.label}
                  </Badge>
                </div>
              </div>

              {property.images.length > 1 && (
                <div className="mt-4 flex gap-3 overflow-x-auto pb-1">
                  {property.images.map((image, index) => (
                    <div
                      key={`${property.id}-${index}-${image}`}
                      className="relative h-20 w-28 shrink-0 overflow-hidden rounded-lg border bg-muted"
                    >
                      <img
                        src={image}
                        alt={`${property.title} - фото ${index + 1}`}
                        className="h-full w-full object-cover"
                      />
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-8">
                <h1 className="text-3xl font-bold tracking-tight">{property.title}</h1>
                <div className="mt-3 flex items-center gap-2 text-muted-foreground">
                  <MapPin className="h-5 w-5" />
                  <span>{property.address}</span>
                </div>

                <div className="mt-6 flex flex-wrap gap-6">
                  <div className="flex items-center gap-2">
                    <Maximize className="h-5 w-5 text-muted-foreground" />
                    <div>
                      <span className="font-semibold">{property.area} м²</span>
                      <span className="ml-1 text-sm text-muted-foreground">площадь</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Building className="h-5 w-5 text-muted-foreground" />
                    <div>
                      <span className="font-semibold">{property.floor}</span>
                      <span className="ml-1 text-sm text-muted-foreground">этаж</span>
                    </div>
                  </div>
                </div>

                <Separator className="my-8" />

                <div>
                  <h2 className="text-xl font-semibold">Описание</h2>
                  <p className="mt-4 leading-relaxed text-muted-foreground">
                    {property.description}
                  </p>
                </div>

                <div className="mt-8">
                  <h2 className="text-xl font-semibold">Особенности</h2>
                  <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                    {property.features.map((feature) => (
                      <li key={feature} className="flex items-center gap-2">
                        <div className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/10">
                          <Check className="h-4 w-4 text-primary" />
                        </div>
                        <span>{feature}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            <div className="mt-8 lg:mt-0">
              <div className="sticky top-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-baseline gap-2">
                      <span className="text-3xl font-bold">
                        {property.price.toLocaleString("ru-RU")} ₽
                      </span>
                      <span className="text-base font-normal text-muted-foreground">/ месяц</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {property.status === "free" ? (
                      <>
                        <Button className="w-full" size="lg" asChild>
                          <Link href="/register">Подать заявку на аренду</Link>
                        </Button>
                        <Button variant="outline" className="w-full" asChild>
                          <Link href="/contacts">Задать вопрос</Link>
                        </Button>
                        <p className="text-sm text-muted-foreground">
                          {interestCount > 0
                            ? `👥 Ещё ${interestCount} заявок на этот объект`
                            : "Объект активно просматривают"}
                        </p>
                      </>
                    ) : (
                      <Button className="w-full" size="lg" variant="secondary" disabled>
                        Помещение недоступно
                      </Button>
                    )}

                    <Separator />

                    <div className="space-y-3 pt-2">
                      <p className="text-sm font-medium">Связаться с нами:</p>
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Phone className="h-4 w-4" />
                        <a href="tel:+74951234567" className="hover:text-foreground">
                          +7 (495) 123-45-67
                        </a>
                      </div>
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Mail className="h-4 w-4" />
                        <a href="mailto:info@uk-etro.ru" className="hover:text-foreground">
                          info@uk-etro.ru
                        </a>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  )
}

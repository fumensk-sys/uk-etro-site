"use client"

import { floorLabel, formatArea } from "@/lib/format-ru"
import { useState } from "react"
import Link from "next/link"
import Image from "next/image"
import { Building, Users, MapPin, MoreVertical, Eye } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { mockProperties } from "@/lib/mock-data"

const buildings = [
  {
    id: "b1",
    name: 'БЦ "Сириус"',
    address: "ул. Ленина, 42",
    totalArea: 2500,
    floors: 5,
    occupancy: 85,
    tenants: 4,
    revenue: 320000,
    image: "/placeholder.svg?height=200&width=300",
  },
  {
    id: "b2",
    name: 'ТЦ "Мира"',
    address: "пр. Мира, 15",
    totalArea: 1800,
    floors: 3,
    occupancy: 100,
    tenants: 2,
    revenue: 240000,
    image: "/placeholder.svg?height=200&width=300",
  },
  {
    id: "b3",
    name: "Складской комплекс",
    address: "ул. Промышленная, 8",
    totalArea: 5000,
    floors: 1,
    occupancy: 50,
    tenants: 1,
    revenue: 120000,
    image: "/placeholder.svg?height=200&width=300",
  },
]

export default function LandlordPropertiesPage() {
  const [selectedBuilding, setSelectedBuilding] = useState<string | null>(null)

  const buildingPremises = selectedBuilding
    ? mockProperties.filter((p) => p.buildingId === selectedBuilding)
    : []

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Мои объекты</h1>
        <p className="mt-1 text-muted-foreground">
          Управление вашими объектами недвижимости
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <div className="grid gap-6 sm:grid-cols-2">
            {buildings.map((building) => (
              <Card
                key={building.id}
                className={`cursor-pointer transition-[box-shadow,border-color] ${
                  selectedBuilding === building.id ? "ring-2 ring-primary" : "hover:shadow-lg"
                }`}
                onClick={() =>
                  setSelectedBuilding(selectedBuilding === building.id ? null : building.id)
                }
              >
                <div className="relative aspect-[3/2] overflow-hidden rounded-t-lg">
                  <Image src={building.image} alt={building.name} fill className="object-cover" />
                  <div className="absolute top-3 right-3">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                        <Button variant="secondary" size="icon" className="h-8 w-8">
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem>
                          <Eye className="mr-2 h-4 w-4" />
                          Подробнее
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
                <CardContent className="pt-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="font-semibold">{building.name}</h3>
                      <p className="text-sm text-muted-foreground flex items-center gap-1">
                        <MapPin className="h-3 w-3" />
                        {building.address}
                      </p>
                    </div>
                    <Badge
                      className={
                        building.occupancy === 100
                          ? "bg-success/10 text-success"
                          : "bg-warning/10 text-warning"
                      }
                    >
                      {building.occupancy}%
                    </Badge>
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-4 text-sm">
                    <div>
                      <p className="text-muted-foreground">Площадь</p>
                      <p className="font-medium">{building.totalArea} м²</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Этажей</p>
                      <p className="font-medium">{building.floors}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Арендаторы</p>
                      <p className="font-medium">{building.tenants}</p>
                    </div>
                  </div>
                  <div className="mt-4 pt-4 border-t">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">Доход / мес</span>
                      <span className="font-semibold">{building.revenue.toLocaleString("ru-RU")} ₽</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        <div>
          <Card className="sticky top-24">
            <CardHeader>
              <CardTitle className="text-lg">
                {selectedBuilding ? buildings.find((b) => b.id === selectedBuilding)?.name : "Выберите объект"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {selectedBuilding ? (
                <div className="space-y-6">
                  <div className="space-y-4">
                    <div>
                      <div className="flex items-center justify-between text-sm mb-2">
                        <span className="text-muted-foreground">Заполняемость</span>
                        <span className="font-medium">
                          {buildings.find((b) => b.id === selectedBuilding)?.occupancy}%
                        </span>
                      </div>
                      <Progress
                        value={buildings.find((b) => b.id === selectedBuilding)?.occupancy}
                        className="h-2"
                      />
                    </div>
                  </div>

                  <div>
                    <h4 className="font-medium mb-3">Помещения</h4>
                    <div className="space-y-2">
                      {buildingPremises.length > 0 ? (
                        buildingPremises.map((premise) => (
                          <div
                            key={premise.id}
                            className="flex items-center justify-between rounded-lg border p-3"
                          >
                            <div>
                              <p className="text-sm font-medium">{premise.title}</p>
                              <p className="text-xs text-muted-foreground">
                                {formatArea(premise.area)} • {floorLabel(premise.floor)}
                              </p>
                            </div>
                            <Badge
                              variant={premise.status === "occupied" ? "default" : "outline"}
                              className={premise.status === "occupied" ? "bg-success/10 text-success" : ""}
                            >
                              {premise.status === "free" && "Свободно"}
                              {premise.status === "occupied" && "Занято"}
                              {premise.status === "maintenance" && "Ремонт"}
                            </Badge>
                          </div>
                        ))
                      ) : (
                        <p className="text-sm text-muted-foreground text-center py-4">
                          Нет данных о помещениях
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-8 text-center">
                  <Building className="h-12 w-12 text-muted-foreground/50" />
                  <p className="mt-4 text-sm text-muted-foreground">
                    Выберите объект для просмотра деталей
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

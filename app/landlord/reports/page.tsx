"use client"

import { useState } from "react"
import { TrendingUp, Building, Calendar, Download, BarChart3, PieChart, LineChart } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

const monthlyData = [
  { month: "Январь", revenue: 650000, occupancy: 82 },
  { month: "Февраль", revenue: 660000, occupancy: 85 },
  { month: "Март", revenue: 670000, occupancy: 85 },
  { month: "Апрель", revenue: 680000, occupancy: 87 },
  { month: "Май", revenue: 680000, occupancy: 87 },
  { month: "Июнь", revenue: 690000, occupancy: 90 },
]

const propertyRevenue = [
  { name: 'БЦ "Сириус"', revenue: 320000, share: 47 },
  { name: 'ТЦ "Мира"', revenue: 240000, share: 35 },
  { name: "Склад", revenue: 120000, share: 18 },
]

export default function LandlordReportsPage() {
  const [period, setPeriod] = useState("6m")

  const totalRevenue = monthlyData.reduce((sum, m) => sum + m.revenue, 0)
  const avgOccupancy = Math.round(
    monthlyData.reduce((sum, m) => sum + m.occupancy, 0) / monthlyData.length
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Отчётность</h1>
          <p className="mt-1 text-muted-foreground">
            Аналитика по вашим объектам недвижимости
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Select value={period} onValueChange={setPeriod}>
            <SelectTrigger className="w-[160px]">
              <Calendar className="mr-2 h-4 w-4" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1m">Последний месяц</SelectItem>
              <SelectItem value="3m">3 месяца</SelectItem>
              <SelectItem value="6m">6 месяцев</SelectItem>
              <SelectItem value="1y">Год</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline">
            <Download className="mr-2 h-4 w-4" />
            Экспорт
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Общий доход</p>
                <p className="mt-2 text-3xl font-bold">
                  {(totalRevenue / 1000000).toFixed(1)}M ₽
                </p>
                <p className="mt-1 text-sm text-green-600">+5.2% vs прошлый период</p>
              </div>
              <div className="rounded-lg bg-green-500/10 p-3">
                <TrendingUp className="h-5 w-5 text-green-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Средняя заполняемость</p>
                <p className="mt-2 text-3xl font-bold">{avgOccupancy}%</p>
                <p className="mt-1 text-sm text-green-600">+3% vs прошлый период</p>
              </div>
              <div className="rounded-lg bg-blue-500/10 p-3">
                <Building className="h-5 w-5 text-blue-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Активных арендаторов</p>
                <p className="mt-2 text-3xl font-bold">7</p>
                <p className="mt-1 text-sm text-muted-foreground">+1 новый</p>
              </div>
              <div className="rounded-lg bg-purple-500/10 p-3">
                <PieChart className="h-5 w-5 text-purple-600" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Динамика доходов</CardTitle>
            <CardDescription>Арендная плата по месяцам</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex h-[250px] items-center justify-center rounded-lg border border-dashed">
              <div className="text-center">
                <LineChart className="mx-auto h-12 w-12 text-muted-foreground/50" />
                <p className="mt-4 text-sm text-muted-foreground">График доходов</p>
              </div>
            </div>
            <div className="mt-6">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Месяц</TableHead>
                    <TableHead className="text-right">Доход</TableHead>
                    <TableHead className="text-right">Заполняемость</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {monthlyData.slice(-4).map((row) => (
                    <TableRow key={row.month}>
                      <TableCell>{row.month}</TableCell>
                      <TableCell className="text-right">
                        {row.revenue.toLocaleString("ru-RU")} ₽
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge variant="outline">{row.occupancy}%</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Доход по объектам</CardTitle>
            <CardDescription>Распределение арендной платы</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex h-[250px] items-center justify-center rounded-lg border border-dashed">
              <div className="text-center">
                <BarChart3 className="mx-auto h-12 w-12 text-muted-foreground/50" />
                <p className="mt-4 text-sm text-muted-foreground">Диаграмма распределения</p>
              </div>
            </div>
            <div className="mt-6 space-y-4">
              {propertyRevenue.map((property) => (
                <div key={property.name} className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div
                      className="h-3 w-3 rounded-full"
                      style={{
                        backgroundColor:
                          property.share > 40 ? "#22c55e" : property.share > 20 ? "#3b82f6" : "#a855f7",
                      }}
                    />
                    <span className="text-sm">{property.name}</span>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-medium">
                      {property.revenue.toLocaleString("ru-RU")} ₽
                    </p>
                    <p className="text-xs text-muted-foreground">{property.share}%</p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

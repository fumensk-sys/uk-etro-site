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
          <h1 className="font-display text-3xl tracking-tight">Отчётность</h1>
          <p className="mt-1 text-muted-foreground">
            Аналитика по вашим объектам недвижимости (демо-данные)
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
                <p className="mt-2 font-display text-3xl">
                  {(totalRevenue / 1000000).toFixed(1)} млн ₽
                </p>
                <p className="mt-1 text-sm text-muted-foreground">за последние 6 месяцев</p>
              </div>
              <div className="rounded-lg bg-success/10 p-3">
                <TrendingUp className="h-5 w-5 text-success" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Средняя заполняемость</p>
                <p className="mt-2 font-display text-3xl">{avgOccupancy}%</p>
                <p className="mt-1 text-sm text-muted-foreground">в среднем за период</p>
              </div>
              <div className="rounded-lg bg-info/10 p-3">
                <Building className="h-5 w-5 text-info" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Объектов в отчёте</p>
                <p className="mt-2 font-display text-3xl">{propertyRevenue.length}</p>
                <p className="mt-1 text-sm text-muted-foreground">приносят доход</p>
              </div>
              <div className="rounded-lg bg-brass/10 p-3">
                <PieChart className="h-5 w-5 text-brass" />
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
                          property.share > 40
                            ? "var(--chart-1)"
                            : property.share > 20
                              ? "var(--chart-2)"
                              : "var(--chart-3)",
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

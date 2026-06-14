import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Download, TrendingUp, Building2, FileText, AlertCircle, CheckCircle2 } from "lucide-react"
import { prisma } from "@/lib/prisma"
import { getRequestCategoryLabel } from "@/lib/labels"

export default async function AdminReportsPage() {
  const activeContractList = await prisma.contract.findMany({
    where: { status: "ACTIVE" },
    select: {
      monthlyRent: true,
      premise: {
        select: { building: { select: { id: true, name: true } } },
      },
    },
  })

  const totalRevenue = activeContractList.reduce((sum, contract) => sum + contract.monthlyRent, 0)
  const activeContracts = activeContractList.length

  const pendingRequests = await prisma.request.count({
    where: { status: { in: ["NEW", "IN_PROGRESS", "CLARIFICATION"] } },
  })
  const completedRequests = await prisma.request.count({
    where: { status: "DONE" },
  })

  const buildings = await prisma.building.findMany({
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  })

  const revenueData = buildings
    .map((building) => {
      const revenue = activeContractList
        .filter((contract) => contract.premise.building.id === building.id)
        .reduce((sum, contract) => sum + contract.monthlyRent, 0)
      return {
        name: building.name,
        isOccupied: revenue > 0,
        revenue,
      }
    })
    .sort((a, b) => b.revenue - a.revenue)

  const requestGroups = await prisma.request.groupBy({
    by: ["type"],
    _count: { type: true },
  })
  const requestsByCategory = Object.fromEntries(requestGroups.map((group) => [group.type, group._count.type]))
  const totalRequests = Object.values(requestsByCategory).reduce((sum, count) => sum + count, 0)

  const summary = [
    {
      title: "Доход в месяц",
      value: `${(totalRevenue / 1_000_000).toFixed(1)} млн ₽`,
      note: "по активным договорам",
      icon: TrendingUp,
      chip: "bg-success/10 text-success",
    },
    {
      title: "Активные договоры",
      value: String(activeContracts),
      note: "действуют сейчас",
      icon: FileText,
      chip: "bg-info/10 text-info",
    },
    {
      title: "Открытые заявки",
      value: String(pendingRequests),
      note: "в работе и на уточнении",
      icon: AlertCircle,
      chip: "bg-warning/10 text-warning",
    },
    {
      title: "Закрыто заявок",
      value: String(completedRequests),
      note: "за всё время",
      icon: CheckCircle2,
      chip: "bg-accent text-accent-foreground",
    },
  ]

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="font-display text-3xl text-foreground">Отчёты и аналитика</h1>
          <p className="text-muted-foreground mt-1">Статистика и показатели эффективности</p>
        </div>
        <div className="flex items-center gap-3">
          <Select defaultValue="month">
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Период" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="week">Неделя</SelectItem>
              <SelectItem value="month">Месяц</SelectItem>
              <SelectItem value="quarter">Квартал</SelectItem>
              <SelectItem value="year">Год</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline">
            <Download className="h-4 w-4 mr-2" />
            Экспорт
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        {summary.map((item) => (
          <Card key={item.title}>
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">{item.title}</p>
                  <p className="font-display text-2xl text-foreground mt-1">{item.value}</p>
                </div>
                <div className={`h-12 w-12 rounded-full flex items-center justify-center ${item.chip}`}>
                  <item.icon className="h-6 w-6" />
                </div>
              </div>
              <p className="text-sm text-muted-foreground mt-2">{item.note}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Доход по объектам</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-6">
              {revenueData.map((item) => {
                const share = totalRevenue > 0 ? Math.round((item.revenue / totalRevenue) * 100) : 0
                return (
                  <div key={item.name}>
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-muted-foreground/70" />
                        <span className="font-medium text-foreground">{item.name}</span>
                      </div>
                      <span className="text-sm text-muted-foreground">
                        {item.isOccupied ? `${share}% дохода` : "свободно"}
                      </span>
                    </div>
                    <div className="w-full bg-muted rounded-full h-2.5">
                      <div className="bg-primary h-2.5 rounded-full transition-all" style={{ width: `${share}%` }} />
                    </div>
                    <p className="text-sm text-muted-foreground mt-1">
                      {item.revenue > 0 ? `Доход: ${(item.revenue / 1000).toFixed(0)} тыс. ₽/мес` : "Договор не заключён"}
                    </p>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Заявки по категориям</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {Object.entries(requestsByCategory).map(([category, count]) => {
                const percentage = totalRequests === 0 ? 0 : Math.round((count / totalRequests) * 100)
                return (
                  <div key={category}>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-foreground">{getRequestCategoryLabel(category)}</span>
                      <span className="text-sm text-muted-foreground">{count} ({percentage}%)</span>
                    </div>
                    <div className="w-full bg-muted rounded-full h-2">
                      <div className="bg-brass h-2 rounded-full" style={{ width: `${percentage}%` }} />
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Финансовая сводка</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-4 bg-muted/40 rounded-xl">
              <p className="text-sm text-muted-foreground">Плановый доход (год)</p>
              <p className="font-display text-2xl text-foreground mt-1">{((totalRevenue * 12) / 1_000_000).toFixed(1)} млн ₽</p>
            </div>
            <div className="p-4 bg-muted/40 rounded-xl">
              <p className="text-sm text-muted-foreground">Средняя ставка</p>
              <p className="font-display text-2xl text-foreground mt-1">
                {activeContracts > 0 ? `${Math.round(totalRevenue / activeContracts).toLocaleString("ru-RU")} ₽/мес` : "—"}
              </p>
            </div>
            <div className="p-4 bg-muted/40 rounded-xl">
              <p className="text-sm text-muted-foreground">Просроченная задолженность</p>
              <p className="font-display text-2xl text-foreground mt-1">0 ₽</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

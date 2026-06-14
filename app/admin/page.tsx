import { StatCard } from "@/components/dashboard/stat-card"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Building2, Users, FileText, AlertCircle, TrendingUp, Inbox } from "lucide-react"
import Link from "next/link"
import { prisma } from "@/lib/prisma"
import {
  getPriorityClass,
  getPriorityLabel,
  getRequestCategoryLabel,
  getRequestStatusClass,
  getRequestStatusLabel,
} from "@/lib/labels"

export default async function AdminDashboardPage() {
  const [
    activeUsers,
    totalRequests,
    openRequests,
    totalContracts,
    totalBuildings,
    recentRequests,
    monthlyRevenueResult,
    totalLandlords,
    buildings,
  ] = await Promise.all([
    prisma.user.count({ where: { isActive: true } }),
    prisma.request.count(),
    prisma.request.count({ where: { status: { notIn: ["DONE", "REJECTED"] } } }),
    prisma.contract.count(),
    prisma.building.count(),
    prisma.request.findMany({
      orderBy: { createdAt: "desc" },
      take: 5,
      include: {
        premise: {
          include: {
            building: {
              select: { id: true, name: true, address: true },
            },
          },
        },
      },
    }),
    prisma.contract.aggregate({
      where: { status: "ACTIVE" },
      _sum: { monthlyRent: true },
    }),
    prisma.user.count({ where: { role: "LANDLORD", isActive: true } }),
    prisma.building.findMany({
      take: 4,
      orderBy: { name: "asc" },
      include: {
        premises: {
          include: {
            contracts: {
              where: { status: "ACTIVE" },
              select: { id: true },
            },
          },
        },
      },
    }),
  ])

  const monthlyRevenue = monthlyRevenueResult._sum.monthlyRent ?? 0

  return (
    <div className="p-8">
      <div className="mb-8">
        <h1 className="font-display text-3xl text-foreground">Панель администратора</h1>
        <p className="mt-1 text-muted-foreground">Обзор всех операций управляющей компании</p>
      </div>

      <div className="mb-8 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Пользователи" value={activeUsers} icon={Users} />
        <StatCard
          title="Заявки"
          value={totalRequests}
          description={`${openRequests} в работе`}
          icon={AlertCircle}
          variant={openRequests > 0 ? "warning" : "default"}
        />
        <StatCard title="Договоры" value={totalContracts} icon={FileText} />
        <StatCard title="Объекты" value={totalBuildings} icon={Building2} />
      </div>

      <div className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-lg">Последние заявки</CardTitle>
            <Link href="/admin/requests">
              <Button variant="ghost" size="sm">Все заявки</Button>
            </Link>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {recentRequests.map((request) => (
                <div
                  key={request.id}
                  className="flex items-center justify-between rounded-xl border border-border/60 p-4 transition-colors hover:bg-muted/50"
                >
                  <div className="flex-1">
                    <p className="font-medium text-foreground">{request.subject}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {getRequestCategoryLabel(request.type)} •{" "}
                      {new Date(request.createdAt).toLocaleDateString("ru-RU")}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className={getPriorityClass(request.priority)}>
                      {getPriorityLabel(request.priority)}
                    </Badge>
                    <Badge variant="outline" className={getRequestStatusClass(request.status)}>
                      {getRequestStatusLabel(request.status)}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-lg">Заполняемость объектов</CardTitle>
            <Link href="/admin/properties">
              <Button variant="ghost" size="sm">Все объекты</Button>
            </Link>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {buildings.map((building) => {
                const totalPremises = building.premises.length
                const activePremises = building.premises.reduce(
                  (sum, premise) => sum + premise.contracts.length,
                  0,
                )
                const occupancyRate =
                  totalPremises > 0
                    ? Math.min(100, Math.round((activePremises / totalPremises) * 100))
                    : 0

                return (
                  <div key={building.id} className="rounded-xl border border-border/60 p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="font-medium text-foreground">{building.name}</p>
                      <span className="text-sm text-muted-foreground">
                        {activePremises} из {totalPremises} · {occupancyRate}%
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-muted">
                      <div
                        className="h-2 rounded-full bg-primary transition-all"
                        style={{ width: `${occupancyRate}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <TrendingUp className="h-5 w-5 text-success" />
              Доходы за месяц
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-display text-3xl text-foreground">
              {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(monthlyRevenue)} ₽
            </p>
            <p className="mt-1 text-sm text-muted-foreground">Сумма активных договоров</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Inbox className="h-5 w-5 text-warning" />
              Открытые заявки
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-display text-3xl text-foreground">{openRequests}</p>
            <p className="mt-1 text-sm text-muted-foreground">Ожидают выполнения</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Users className="h-5 w-5 text-info" />
              Арендодатели
            </CardTitle>
          </CardHeader>
          <CardContent>
            {totalLandlords > 0 ? (
              <>
                <p className="font-display text-3xl text-foreground">{totalLandlords}</p>
                <p className="mt-1 text-sm text-muted-foreground">Активных на платформе</p>
              </>
            ) : (
              <div className="space-y-3">
                <p className="text-lg font-semibold text-foreground">Арендодателей пока нет</p>
                <Button variant="outline" asChild>
                  <Link href="/admin/users">Пригласить</Link>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

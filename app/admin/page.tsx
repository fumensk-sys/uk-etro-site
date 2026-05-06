import { StatCard } from "@/components/dashboard/stat-card"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Building2, Users, FileText, AlertCircle, TrendingUp, Clock } from "lucide-react"
import Link from "next/link"
import { prisma } from "@/lib/prisma"

export default async function AdminDashboardPage() {
  const [
    activeUsers,
    totalRequests,
    totalContracts,
    totalBuildings,
    recentRequests,
    monthlyRevenueResult,
    totalLandlords,
    buildings,
  ] = await Promise.all([
    prisma.user.count({ where: { isActive: true } }),
    prisma.request.count(),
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

  const getStatusBadge = (status: string) => {
    const styles: Record<string, string> = {
      NEW: "bg-blue-100 text-blue-700",
      IN_PROGRESS: "bg-amber-100 text-amber-700",
      DONE: "bg-emerald-100 text-emerald-700",
      REJECTED: "bg-gray-100 text-gray-700",
      CLARIFICATION: "bg-orange-100 text-orange-700",
    }
    const labels: Record<string, string> = {
      NEW: "Новая",
      IN_PROGRESS: "В работе",
      DONE: "Завершена",
      REJECTED: "Отклонена",
      CLARIFICATION: "Уточнение",
    }
    return <Badge className={styles[status] ?? styles.NEW}>{labels[status] ?? status}</Badge>
  }

  const getPriorityBadge = (priority: string) => {
    const styles: Record<string, string> = {
      LOW: "bg-gray-100 text-gray-600",
      MEDIUM: "bg-blue-100 text-blue-600",
      HIGH: "bg-orange-100 text-orange-600",
    }
    const labels: Record<string, string> = {
      LOW: "Низкий",
      MEDIUM: "Средний",
      HIGH: "Высокий",
    }
    return (
      <Badge variant="outline" className={styles[priority] ?? styles.MEDIUM}>
        {labels[priority] ?? priority}
      </Badge>
    )
  }

  return (
    <div className="p-8">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold text-gray-900">Панель администратора</h1>
        <p className="mt-1 text-gray-500">Обзор всех операций управляющей компании</p>
      </div>

      <div className="mb-8 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Пользователи" value={activeUsers} icon={Users} trend={{ value: 2, isPositive: true }} />
        <StatCard title="Заявки" value={totalRequests} icon={AlertCircle} trend={{ value: 5, isPositive: true }} />
        <StatCard title="Договоры" value={totalContracts} icon={FileText} trend={{ value: 3, isPositive: true }} />
        <StatCard title="Объекты" value={totalBuildings} icon={Building2} trend={{ value: 2, isPositive: true }} />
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
                  className="flex items-center justify-between rounded-lg border border-gray-100 p-4 transition-colors hover:bg-gray-50"
                >
                  <div className="flex-1">
                    <p className="font-medium text-gray-900">{request.subject}</p>
                    <p className="mt-1 text-sm text-gray-500">
                      {request.type} • {new Date(request.createdAt).toLocaleDateString("ru-RU")}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {getPriorityBadge(request.priority)}
                    {getStatusBadge(request.status)}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-lg">Статистика по объектам</CardTitle>
            <Link href="/admin/properties">
              <Button variant="ghost" size="sm">Все объекты</Button>
            </Link>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {buildings.map((building) => {
                const activePremises = building.premises.reduce((sum, premise) => sum + premise.contracts.length, 0)
                const occupancyRate = Math.min(100, Math.round((activePremises / 10) * 100))

                return (
                  <div key={building.id} className="rounded-lg border border-gray-100 p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="font-medium text-gray-900">{building.name}</p>
                      <span className="text-sm text-gray-500">{occupancyRate}% занято</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-gray-100">
                      <div className="h-2 rounded-full bg-emerald-500 transition-all" style={{ width: `${occupancyRate}%` }} />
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
              <TrendingUp className="h-5 w-5 text-emerald-500" />
              Доходы за месяц
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-semibold text-gray-900">
              {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(monthlyRevenue)} ₽
            </p>
            <p className="mt-1 text-sm text-emerald-600">Сумма активных договоров</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Clock className="h-5 w-5 text-amber-500" />
              Среднее время закрытия
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-semibold text-gray-900">2.3 дня</p>
            <p className="mt-1 text-sm text-emerald-600">-15% к прошлому месяцу</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Users className="h-5 w-5 text-blue-500" />
              Новые арендодатели
            </CardTitle>
          </CardHeader>
          <CardContent>
            {totalLandlords > 0 ? (
              <>
                <p className="text-3xl font-semibold text-gray-900">+{totalLandlords}</p>
                <p className="mt-1 text-sm text-gray-500">За последний месяц</p>
              </>
            ) : (
              <div className="space-y-3">
                <p className="text-lg font-semibold text-gray-900">Новых арендодателей нет</p>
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

import Link from 'next/link'
import { Building, TrendingUp, Users, AlertCircle, ArrowRight, BarChart3 } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { StatCard } from '@/components/dashboard/stat-card'
import { mockProperties } from '@/lib/mock-data'
import { getCurrentUserFromCookies } from '@/lib/auth-server'
import { prisma } from '@/lib/prisma'

export default async function LandlordDashboard() {
  const currentUser = await getCurrentUserFromCookies()
  const totalProperties = 4
  const occupiedProperties = mockProperties.filter((property) => property.status === 'occupied').length
  const occupancyRate = Math.round((occupiedProperties / totalProperties) * 100)
  const totalRevenue = 680000
  const pendingRequests = currentUser
    ? await prisma.request.count({
        where: {
          premise: {
            building: {
              landlordId: currentUser.id,
            },
          },
          status: { in: ['NEW', 'IN_PROGRESS', 'CLARIFICATION'] },
        },
      })
    : 0

  const recentRequests = currentUser
    ? await prisma.request.findMany({
        where: {
          premise: {
            building: {
              landlordId: currentUser.id,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 3,
        include: {
          premise: {
            include: {
              building: true,
            },
          },
        },
      })
    : []

  const propertyStats = [
    { name: 'БЦ "Сириус"', occupancy: 85, revenue: 320000, tenants: 4 },
    { name: 'ТЦ "Мира"', occupancy: 100, revenue: 240000, tenants: 2 },
    { name: 'Склад "Промышленный"', occupancy: 50, revenue: 120000, tenants: 1 },
  ]

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          {currentUser?.firstName ? `Добро пожаловать, ${currentUser.firstName}!` : "Добро пожаловать!"}
        </h1>
        <p className="mt-1 text-muted-foreground">Обзор ваших объектов недвижимости</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Всего объектов" value={totalProperties} icon={Building} />
        <StatCard title="Заполняемость" value={`${occupancyRate}%`} icon={Users} variant={occupancyRate >= 80 ? 'success' : occupancyRate >= 50 ? 'warning' : 'destructive'} />
        <StatCard title="Доход (мес)" value={`${(totalRevenue / 1000).toFixed(0)}K ₽`} icon={TrendingUp} trend={{ value: 5.2, isPositive: true }} />
        <StatCard title="Активные заявки" value={pendingRequests} icon={AlertCircle} variant={pendingRequests > 0 ? 'warning' : 'default'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-lg">Мои объекты</CardTitle>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/landlord/properties">
                Все объекты
                <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {propertyStats.map((property) => (
                <div key={property.name} className="rounded-lg border p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-medium">{property.name}</p>
                      <p className="text-sm text-muted-foreground">{property.tenants} арендаторов</p>
                    </div>
                    <Badge variant={property.occupancy === 100 ? 'default' : 'secondary'} className={property.occupancy === 100 ? 'bg-green-500/10 text-green-600' : ''}>
                      {property.occupancy}% занято
                    </Badge>
                  </div>
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">Заполняемость</span>
                      <span className="font-medium">{property.occupancy}%</span>
                    </div>
                    <Progress value={property.occupancy} className="h-2" />
                  </div>
                  <div className="mt-3 pt-3 border-t">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">Доход в месяц</span>
                      <span className="font-medium">{property.revenue.toLocaleString('ru-RU')} ₽</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-lg">Доходы по месяцам</CardTitle>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/landlord/reports">
                Отчёты
                <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            <div className="flex h-[300px] items-center justify-center rounded-lg border border-dashed">
              <div className="text-center">
                <BarChart3 className="mx-auto h-12 w-12 text-muted-foreground/50" />
                <p className="mt-4 text-sm text-muted-foreground">График доходов</p>
                <p className="mt-1 text-xs text-muted-foreground">Данные за последние 6 месяцев</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-lg">Последние заявки по объектам</CardTitle>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/landlord/requests">
              Все заявки
              <ArrowRight className="ml-1 h-4 w-4" />
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {recentRequests.map((request) => (
              <div key={request.id} className="flex items-start gap-4 rounded-lg border p-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-medium truncate">{request.subject}</p>
                    <Badge variant={request.status === 'DONE' ? 'outline' : 'secondary'}>
                      {request.status === 'NEW' && 'Новая'}
                      {request.status === 'IN_PROGRESS' && 'В работе'}
                      {request.status === 'CLARIFICATION' && 'Уточнение'}
                      {request.status === 'DONE' && 'Выполнена'}
                      {request.status === 'REJECTED' && 'Отклонена'}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {request.premise.building.name}, помещение {request.premise.number} • {request.type}
                  </p>
                </div>
                <span className="text-sm text-muted-foreground shrink-0">
                  {new Date(request.createdAt).toLocaleDateString('ru-RU')}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

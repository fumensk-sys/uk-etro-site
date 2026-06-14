import Link from 'next/link'
import { Building, TrendingUp, Users, AlertCircle, ArrowRight, BarChart3 } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { StatCard } from '@/components/dashboard/stat-card'
import { getCurrentUserFromCookies } from '@/lib/auth-server'
import { prisma } from '@/lib/prisma'
import { getRequestCategoryLabel, getRequestStatusLabel } from '@/lib/labels'

export default async function LandlordDashboard() {
  const currentUser = await getCurrentUserFromCookies()

  const buildings = currentUser
    ? await prisma.building.findMany({
        where: { landlordId: currentUser.id },
        orderBy: { name: 'asc' },
        include: {
          premises: {
            include: {
              contracts: {
                where: { status: 'ACTIVE' },
                select: { monthlyRent: true, tenantId: true },
              },
            },
          },
        },
      })
    : []

  const propertyStats = buildings.map((building) => {
    const totalPremises = building.premises.length
    const occupiedPremises = building.premises.filter((premise) => premise.contracts.length > 0).length
    const revenue = building.premises.reduce(
      (sum, premise) => sum + premise.contracts.reduce((acc, contract) => acc + contract.monthlyRent, 0),
      0,
    )
    const tenants = new Set(
      building.premises.flatMap((premise) => premise.contracts.map((contract) => contract.tenantId)),
    ).size

    return {
      id: building.id,
      name: building.name,
      occupancy: totalPremises > 0 ? Math.round((occupiedPremises / totalPremises) * 100) : 0,
      revenue,
      tenants,
    }
  })

  const totalProperties = buildings.length
  const totalRevenue = propertyStats.reduce((sum, item) => sum + item.revenue, 0)
  const allPremises = buildings.flatMap((building) => building.premises)
  const occupancyRate =
    allPremises.length > 0
      ? Math.round(
          (allPremises.filter((premise) => premise.contracts.length > 0).length / allPremises.length) * 100,
        )
      : 0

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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl tracking-tight">
          {currentUser?.firstName ? `Добро пожаловать, ${currentUser.firstName}!` : "Добро пожаловать!"}
        </h1>
        <p className="mt-1 text-muted-foreground">Обзор ваших объектов недвижимости</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Всего объектов" value={totalProperties} icon={Building} />
        <StatCard title="Заполняемость" value={`${occupancyRate}%`} icon={Users} variant={occupancyRate >= 80 ? 'success' : occupancyRate >= 50 ? 'warning' : 'destructive'} />
        <StatCard title="Доход (мес)" value={`${Math.round(totalRevenue / 1000).toLocaleString('ru-RU')} тыс. ₽`} icon={TrendingUp} description="по активным договорам" />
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
              {propertyStats.length === 0 && (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  За вами пока не закреплено ни одного объекта.
                </p>
              )}
              {propertyStats.map((property) => (
                <div key={property.id} className="rounded-xl border p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-medium">{property.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {property.tenants > 0 ? `Арендаторов: ${property.tenants}` : 'Арендаторов нет'}
                      </p>
                    </div>
                    <Badge
                      variant={property.occupancy === 100 ? 'default' : 'secondary'}
                      className={property.occupancy === 100 ? 'bg-success/10 text-success' : ''}
                    >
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
            <div className="flex h-[300px] items-center justify-center rounded-xl border border-dashed">
              <div className="text-center">
                <BarChart3 className="mx-auto h-12 w-12 text-muted-foreground/50" />
                <p className="mt-4 text-sm text-muted-foreground">График появится после накопления данных</p>
                <p className="mt-1 text-xs text-muted-foreground">Доходы считаются по активным договорам</p>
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
            {recentRequests.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">Заявок пока нет.</p>
            )}
            {recentRequests.map((request) => (
              <div key={request.id} className="flex items-start gap-4 rounded-xl border p-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-medium truncate">{request.subject}</p>
                    <Badge variant={request.status === 'DONE' ? 'outline' : 'secondary'}>
                      {getRequestStatusLabel(request.status)}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {request.premise.building.name}, помещение {request.premise.number} •{' '}
                    {getRequestCategoryLabel(request.type)}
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

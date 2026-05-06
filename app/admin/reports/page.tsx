import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { mockProperties, mockContracts } from "@/lib/mock-data"
import { Download, TrendingUp, TrendingDown, Building2, FileText, AlertCircle, Users } from "lucide-react"
import { prisma } from "@/lib/prisma"

export default async function AdminReportsPage() {
  const totalRevenue = mockContracts.filter((contract) => contract.status === "active").reduce((sum, contract) => sum + contract.monthlyRent, 0)
  const activeContracts = mockContracts.filter((contract) => contract.status === "active").length
  const pendingRequests = await prisma.request.count({
    where: { status: { in: ["NEW", "IN_PROGRESS", "CLARIFICATION"] } },
  })
  const completedRequests = await prisma.request.count({
    where: { status: "DONE" },
  })

  const occupancyData = mockProperties.map((property) => {
    const propertyContracts = mockContracts.filter((contract) => contract.propertyId === property.id && contract.status === "active")
    return {
      name: property.title,
      occupancy: Math.round((propertyContracts.length / 10) * 100),
      revenue: propertyContracts.reduce((sum, contract) => sum + contract.monthlyRent, 0),
    }
  })

  const requestGroups = await prisma.request.groupBy({
    by: ["type"],
    _count: { type: true },
  })
  const requestsByCategory = Object.fromEntries(requestGroups.map((group) => [group.type, group._count.type]))
  const totalRequests = Object.values(requestsByCategory).reduce((sum, count) => sum + count, 0)

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Отчёты и аналитика</h1>
          <p className="text-gray-500 mt-1">Статистика и показатели эффективности</p>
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
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-gray-500">Общий доход</p>
                <p className="text-2xl font-semibold text-gray-900 mt-1">{(totalRevenue / 1000000).toFixed(1)} млн ₽</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-emerald-100 flex items-center justify-center">
                <TrendingUp className="h-6 w-6 text-emerald-600" />
              </div>
            </div>
            <p className="text-sm text-emerald-600 mt-2 flex items-center gap-1">
              <TrendingUp className="h-3.5 w-3.5" />
              +12% к прошлому месяцу
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-gray-500">Активные договоры</p>
                <p className="text-2xl font-semibold text-gray-900 mt-1">{activeContracts}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-blue-100 flex items-center justify-center">
                <FileText className="h-6 w-6 text-blue-600" />
              </div>
            </div>
            <p className="text-sm text-emerald-600 mt-2 flex items-center gap-1">
              <TrendingUp className="h-3.5 w-3.5" />
              +5% к прошлому месяцу
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-gray-500">Открытые заявки</p>
                <p className="text-2xl font-semibold text-gray-900 mt-1">{pendingRequests}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-amber-100 flex items-center justify-center">
                <AlertCircle className="h-6 w-6 text-amber-600" />
              </div>
            </div>
            <p className="text-sm text-red-600 mt-2 flex items-center gap-1">
              <TrendingDown className="h-3.5 w-3.5" />
              +3 за сегодня
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-gray-500">Закрыто заявок</p>
                <p className="text-2xl font-semibold text-gray-900 mt-1">{completedRequests}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-purple-100 flex items-center justify-center">
                <Users className="h-6 w-6 text-purple-600" />
              </div>
            </div>
            <p className="text-sm text-emerald-600 mt-2 flex items-center gap-1">
              <TrendingUp className="h-3.5 w-3.5" />
              92% удовлетворённость
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Заполняемость объектов</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-6">
              {occupancyData.map((item) => (
                <div key={item.name}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-gray-400" />
                      <span className="font-medium text-gray-900">{item.name}</span>
                    </div>
                    <span className="text-sm text-gray-500">{item.occupancy}%</span>
                  </div>
                  <div className="w-full bg-gray-100 rounded-full h-2.5">
                    <div className="bg-blue-600 h-2.5 rounded-full transition-all" style={{ width: `${item.occupancy}%` }} />
                  </div>
                  <p className="text-sm text-gray-500 mt-1">Доход: {(item.revenue / 1000).toFixed(0)} тыс. ₽/мес</p>
                </div>
              ))}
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
                      <span className="text-gray-900">{category}</span>
                      <span className="text-sm text-gray-500">{count} ({percentage}%)</span>
                    </div>
                    <div className="w-full bg-gray-100 rounded-full h-2">
                      <div className="bg-emerald-500 h-2 rounded-full" style={{ width: `${percentage}%` }} />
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
            <div className="p-4 bg-gray-50 rounded-lg">
              <p className="text-sm text-gray-500">Плановый доход (год)</p>
              <p className="text-2xl font-semibold text-gray-900 mt-1">{((totalRevenue * 12) / 1000000).toFixed(1)} млн ₽</p>
            </div>
            <div className="p-4 bg-gray-50 rounded-lg">
              <p className="text-sm text-gray-500">Средняя ставка</p>
              <p className="text-2xl font-semibold text-gray-900 mt-1">{Math.round(totalRevenue / activeContracts).toLocaleString()} ₽/мес</p>
            </div>
            <div className="p-4 bg-gray-50 rounded-lg">
              <p className="text-sm text-gray-500">Просроченная задолженность</p>
              <p className="text-2xl font-semibold text-gray-900 mt-1">0 ₽</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

import Link from 'next/link'
import { FileText, MessageSquare, AlertCircle, Clock, ArrowRight, CheckCircle2, FileSignature } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { StatCard } from '@/components/dashboard/stat-card'
import { EmptyState } from '@/components/EmptyState'
import { getCurrentUserFromCookies } from '@/lib/auth-server'
import { prisma } from '@/lib/prisma'
import {
  getRequestCategoryLabel,
  getRequestStatusClass,
  getRequestStatusLabel,
} from '@/lib/labels'

export default async function TenantDashboard() {
  const currentUser = await getCurrentUserFromCookies()
  const activeContracts = currentUser
    ? await prisma.contract.count({
        where: {
          tenantId: currentUser.id,
          status: 'ACTIVE',
        },
      })
    : 0
  const openRequests = currentUser
    ? await prisma.request.count({
        where: {
          authorId: currentUser.id,
          status: { in: ['NEW', 'IN_PROGRESS', 'CLARIFICATION'] },
        },
      })
    : 0
  const overdueRequests = currentUser
    ? await prisma.request.count({
        where: {
          authorId: currentUser.id,
          slaDeadline: { lt: new Date() },
          status: { in: ['NEW', 'IN_PROGRESS', 'CLARIFICATION'] },
        },
      })
    : 0
  const pendingDocs = currentUser
    ? await prisma.document.count({
        where: {
          contract: {
            tenantId: currentUser.id,
          },
          sbisStatus: {
            in: ['PENDING', 'SENT'],
          },
        },
      })
    : 0
  const recentRequests = currentUser
    ? await prisma.request.findMany({
        where: { authorId: currentUser.id },
        orderBy: { createdAt: 'desc' },
        take: 3,
      })
    : []
  // Лента событий собирается из реальных заявок пользователя
  const recentActivity = currentUser
    ? await prisma.request.findMany({
        where: { authorId: currentUser.id },
        orderBy: { createdAt: 'desc' },
        take: 4,
        select: { id: true, subject: true, status: true, createdAt: true },
      })
    : []

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl tracking-tight">
          {currentUser?.firstName ? `Добро пожаловать, ${currentUser.firstName}!` : "Добро пожаловать!"}
        </h1>
        <p className="mt-1 text-muted-foreground">Обзор вашего личного кабинета арендатора</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Активные договоры" value={activeContracts} icon={FileText} />
        <StatCard title="Открытые заявки" value={openRequests} icon={MessageSquare} variant={openRequests > 0 ? 'warning' : 'default'} />
        <StatCard title="Просроченные заявки" value={overdueRequests} icon={AlertCircle} variant={overdueRequests > 0 ? 'destructive' : 'success'} />
        <StatCard title="На подписании" value={pendingDocs} icon={FileSignature} variant={pendingDocs > 0 ? 'warning' : 'default'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-lg">Последние заявки</CardTitle>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/dashboard/requests">
                Все заявки
                <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {recentRequests.length > 0 ? (
                recentRequests.map((request) => (
                  <Link
                    key={request.id}
                    href={`/dashboard/requests/${request.id}`}
                    className="flex items-start gap-4 rounded-lg border p-4 transition-colors hover:bg-muted/50"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-medium truncate">{request.subject}</p>
                        <Badge variant="outline" className={getRequestStatusClass(request.status)}>
                          {getRequestStatusLabel(request.status)}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground truncate">
                        {getRequestCategoryLabel(request.type)} •{' '}
                        {new Date(request.createdAt).toLocaleDateString('ru-RU')}
                      </p>
                    </div>
                    {request.priority === 'HIGH' && (
                      <Badge variant="destructive" className="shrink-0">Срочно</Badge>
                    )}
                  </Link>
                ))
              ) : (
                <EmptyState
                  icon={CheckCircle2}
                  title="Нет активных заявок"
                  description="Здесь будут отображаться ваши обращения в управляющую компанию."
                />
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-lg">Последние события</CardTitle>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/dashboard/requests">
                Все
                <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {recentActivity.length === 0 && (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  Событий пока нет — они появятся после первой заявки.
                </p>
              )}
              {recentActivity.map((activity) => (
                <Link
                  key={activity.id}
                  href={`/dashboard/requests/${activity.id}`}
                  className="flex items-start gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/50"
                >
                  <div className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-primary" />
                  <div className="flex-1 min-w-0">
                    <p className="truncate text-sm font-medium">{activity.subject}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Статус: {getRequestStatusLabel(activity.status)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      <Clock className="mr-1 inline h-3 w-3" />
                      {new Date(activity.createdAt).toLocaleDateString('ru-RU', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Быстрые действия</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-3">
            <Button asChild>
              <Link href="/dashboard/requests/new">
                <MessageSquare className="mr-2 h-4 w-4" />
                Создать заявку
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/dashboard/contracts">
                <FileText className="mr-2 h-4 w-4" />
                Мои договоры
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/dashboard/settings">Настройки профиля</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

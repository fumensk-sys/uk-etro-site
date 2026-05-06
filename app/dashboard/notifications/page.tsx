'use client'

import { useState } from 'react'
import { Bell, Check, CheckCheck, Clock, FileText, MessageSquare, AlertCircle } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { mockNotifications } from '@/lib/mock-data'

const notificationIcons = {
  document: FileText,
  request: MessageSquare,
  alert: AlertCircle,
  default: Bell,
}

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState(mockNotifications)
  
  const unreadCount = notifications.filter(n => !n.isRead).length

  const markAsRead = (id: string) => {
    setNotifications(prev => 
      prev.map(n => n.id === id ? { ...n, isRead: true } : n)
    )
  }

  const markAllAsRead = () => {
    setNotifications(prev => prev.map(n => ({ ...n, isRead: true })))
  }

  const getIcon = (title: string) => {
    if (title.includes('документ') || title.includes('Документ')) return notificationIcons.document
    if (title.includes('заявк') || title.includes('Заявк')) return notificationIcons.request
    return notificationIcons.default
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Уведомления</h1>
          <p className="mt-1 text-muted-foreground">
            {unreadCount > 0 
              ? `${unreadCount} непрочитанных уведомлений`
              : 'Все уведомления прочитаны'
            }
          </p>
        </div>
        {unreadCount > 0 && (
          <Button variant="outline" onClick={markAllAsRead}>
            <CheckCheck className="mr-2 h-4 w-4" />
            Отметить все как прочитанные
          </Button>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            Все уведомления
            {unreadCount > 0 && (
              <Badge variant="secondary" className="ml-2">{unreadCount}</Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {notifications.map((notification) => {
              const Icon = getIcon(notification.title)
              
              return (
                <div
                  key={notification.id}
                  className={`flex items-start gap-4 rounded-lg border p-4 transition-colors ${
                    !notification.isRead 
                      ? 'bg-primary/5 border-primary/20' 
                      : 'hover:bg-muted/50'
                  }`}
                >
                  <div className={`mt-0.5 rounded-lg p-2 ${
                    !notification.isRead 
                      ? 'bg-primary/10 text-primary' 
                      : 'bg-muted text-muted-foreground'
                  }`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <p className={`font-medium ${!notification.isRead ? '' : 'text-foreground'}`}>
                        {notification.title}
                      </p>
                      {!notification.isRead && (
                        <Badge variant="secondary" className="shrink-0">Новое</Badge>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {notification.body}
                    </p>
                    <div className="mt-2 flex items-center gap-4">
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        {new Date(notification.createdAt).toLocaleDateString('ru-RU', {
                          day: 'numeric',
                          month: 'long',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {!notification.isRead && (
                        <Button 
                          variant="ghost" 
                          size="sm"
                          className="h-auto p-0 text-xs text-primary hover:text-primary hover:bg-transparent"
                          onClick={() => markAsRead(notification.id)}
                        >
                          <Check className="mr-1 h-3 w-3" />
                          Прочитано
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}

            {notifications.length === 0 && (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Bell className="h-12 w-12 text-muted-foreground/50" />
                <p className="mt-4 text-sm text-muted-foreground">
                  Нет уведомлений
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

/**
 * Ссылка уведомления на объект (ТЗ 3.3.2): относительный путь кабинета,
 * доступного получателю по роли. Открытие требует входа — неавторизованного
 * пользователя `proxy.ts` отправляет на /login.
 */
import type { NotificationEntity } from "./events"

const TENANT_ROLES = new Set(["TENANT"])

export function notificationLink(entity: NotificationEntity, role: string): string {
  const tenant = TENANT_ROLES.has(role)
  const id = encodeURIComponent(entity.id)
  switch (entity.type) {
    case "request":
      // Кабинет сотрудника (чат 3) заменит путь для EMPLOYEE на /employee/…
      return tenant ? `/dashboard/requests/${id}` : `/admin/requests/${id}`
    case "tenant-document":
    case "contract-document":
      return tenant ? "/dashboard/contracts" : "/admin/contracts"
    case "meter-period":
      return tenant ? "/dashboard/meters" : "/admin/meters"
    case "lead":
      return "/admin/leads"
    case "connector":
      // Состояние Exchange-коннектора живёт на отдельной панели (п. 5.3 handoff), не в переписке.
      return "/admin/connector"
    case "premise":
      // Экран доступности помещений (чат 5, ТЗ 3.7): подсвечивает помещение из напоминания.
      return `/admin/availability?premise=${id}`
  }
}

/** Только внутренний путь: защищает от открытого редиректа из шаблона или данных. */
export function isSafeInternalLink(link: string): boolean {
  return link.startsWith("/") && !link.startsWith("//") && !link.includes("\\") && !/[\r\n]/.test(link)
}

export function absoluteLink(link: string, publicOrigin: string | null): string | null {
  if (!publicOrigin || !isSafeInternalLink(link)) return null
  return new URL(link, publicOrigin).toString()
}

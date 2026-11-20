/**
 * Вход в редактор правил уведомлений из ленты сотрудников. Редактор открыт
 * только администратору (`lib/surface/modules/notifications.ts`): другим
 * ролям ссылка не показывается, она вела бы на 404.
 */
export const NOTIFICATION_RULES_HREF = "/admin/notification-rules"

export function notificationRulesHref(role: string | null | undefined): string | undefined {
  return role === "ADMIN" ? NOTIFICATION_RULES_HREF : undefined
}

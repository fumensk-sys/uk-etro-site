/** Лента сообщает колокольчику новое число непрочитанных без повторного запроса. */
export const UNREAD_COUNT_EVENT = "uketro:notifications-unread"

export function notifyUnreadCountChanged(unreadCount: number) {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent(UNREAD_COUNT_EVENT, { detail: unreadCount }))
}

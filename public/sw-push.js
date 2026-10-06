/*
 * Service worker веб-уведомлений УК «ЭТРО» (ТЗ 3.3.4).
 * Показывает нейтральное уведомление без содержания писем, документов и
 * персональных данных; по нажатию открывает кабинет — вход обязателен.
 * Если у кабинета есть свой service worker (PWA), он подключает этот файл
 * через importScripts("/sw-push.js") вместо отдельной регистрации.
 */
self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  const title = typeof data.title === "string" && data.title ? data.title : "УК «ЭТРО»"
  const body = typeof data.body === "string" && data.body ? data.body : "Новое уведомление в личном кабинете"
  const url = typeof data.url === "string" && data.url.startsWith("/") && !data.url.startsWith("//") ? data.url : "/"
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag: typeof data.tag === "string" ? data.tag : undefined,
      icon: "/icon.svg",
      badge: "/icon-light-32x32.png",
      data: { url },
    }),
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const path = (event.notification.data && event.notification.data.url) || "/"
  const target = new URL(path, self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => client.url === target && "focus" in client)
      return open ? open.focus() : self.clients.openWindow(target)
    }),
  )
})

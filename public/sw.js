/*
 * Service worker кабинета сотрудника (ТЗ 2.2). Владелец — чат 3.
 * Только оболочка для установки на главный экран: офлайн-режима нет, данные заданий
 * и ответы API не кэшируются, все запросы идут в сеть как обычно.
 * Push-уведомления подключает чат 4 в /sw-push.js.
 */

try {
  importScripts("/sw-push.js")
} catch (error) {
  // sw-push.js ещё нет или он не загрузился — кабинет работает без push.
}

self.addEventListener("install", () => {
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim())
})

// Обработчика fetch нет намеренно: браузеру он для установки не нужен, а пустой обработчик
// только замедляет каждый запрос.

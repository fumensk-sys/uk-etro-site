/**
 * Регистрация service worker для подписки на веб-уведомления.
 *
 * Кабинет сотрудника (`/employee`, чат 3) регистрирует свой `sw.js` со scope
 * `/employee`, а тот импортирует `/sw-push.js`. На его страницах подписка идёт
 * через эту регистрацию: отдельный `register("/sw-push.js")` создал бы вторую
 * регистрацию со scope `/`, подписка ушла бы в неё, а кабинет показывал бы
 * «выключено». В остальных кабинетах — `/sw-push.js` со scope `/`.
 */
export const PUSH_SW_URL = "/sw-push.js"
export const EMPLOYEE_SCOPE = "/employee"

type Container = Pick<ServiceWorkerContainer, "getRegistration" | "register">

export function isEmployeeCabinet(pathname: string): boolean {
  return pathname === EMPLOYEE_SCOPE || pathname.startsWith(`${EMPLOYEE_SCOPE}/`)
}

export async function pushRegistration(container: Container, pathname: string): Promise<ServiceWorkerRegistration> {
  if (isEmployeeCabinet(pathname)) {
    // Регистрация, под которой открыта страница кабинета, — sw.js со scope /employee.
    const cabinet = await container.getRegistration(pathname)
    if (cabinet) return cabinet
  }
  return container.register(PUSH_SW_URL)
}

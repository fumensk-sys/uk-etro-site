import { redirect } from "next/navigation"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"

/**
 * Ссылка уведомления «Остановка обмена с почтой» ведёт в /admin/mail: администратору открывается панель
 * коннектора, договорному отделу — очередь ручного разбора.
 */
export default async function AdminMailPage() {
  const user = await getCurrentUserFromCookies()
  redirect(user?.role === "ADMIN" && getCapability("ingest").enabled ? "/admin/connector" : "/admin/mail/queue")
}

import type { AdminOverview } from "@/lib/admin-overview"

// Плитки сводки /admin. Общие для страницы (сервер решает, какие из них ссылки) и клиента.
export const ADMIN_TILES: ReadonlyArray<{ key: keyof AdminOverview; label: string; href: string }> = [
  { key: "newRequests", label: "Новые заявки", href: "/admin/requests" },
  { key: "inProgress", label: "В работе", href: "/admin/requests" },
  { key: "overdue", label: "Просроченные", href: "/admin/requests" },
  { key: "slaPercent", label: "Соблюдение сроков, %", href: "/admin/reports" },
  { key: "documents", label: "Документы", href: "/admin/contracts" },
  { key: "freePremises", label: "Свободно", href: "/admin/properties" },
  { key: "occupiedPremises", label: "Занято", href: "/admin/properties" },
  { key: "averageRating", label: "Средняя оценка", href: "/admin/reports" },
]

import { isStaffRole } from "@/lib/role-policy"

export const HELPDESK_STATUS_FILTERS = [
  { value: "all", label: "Все" },
  { value: "new", label: "Новые" },
  { value: "in_progress", label: "В работе" },
  { value: "done", label: "Выполнена" },
  { value: "rejected", label: "Отклонена" },
] as const

export function filterHelpdeskHistory<T extends { status: string }>(rows: T[], status: string): T[] {
  if (status === "all") return rows
  return rows.filter((row) => row.status === status)
}

// Правило линии Этапа 1. Маршруты заявок перешли на requestAccessWhere (lib/access/requests.ts).
export function helpdeskRequestAccessWhere(userId: string, role: string) {
  if (isStaffRole(role)) return {}
  if (role === "LANDLORD") {
    return { premise: { building: { landlordId: userId } } }
  }
  return { authorId: userId, isPlanned: false }
}

import { requestStatusGroup, type RequestStatusGroup } from "@/lib/requests/status-view"
import { isStaffRole } from "@/lib/role-policy"

export const HELPDESK_STATUS_FILTERS = [
  { value: "all", label: "Все" },
  { value: "new", label: "Новые" },
  { value: "in_progress", label: "В работе" },
  { value: "done", label: "Выполнена" },
  { value: "rejected", label: "Отклонена" },
] as const

// Фильтр — группа статусов (lib/requests/status-view.ts): «В работе» — всё, что взято в работу и ещё
// не завершено, включая уточнение, паузу и согласование; «Отклонена» — отклонённые и отменённые.
const FILTER_GROUPS: Record<string, readonly RequestStatusGroup[]> = {
  new: ["new"],
  in_progress: ["in_progress", "clarification"],
  done: ["done"],
  rejected: ["rejected"],
}

export function filterHelpdeskHistory<T extends { status: string }>(rows: T[], status: string): T[] {
  if (status === "all") return rows
  const groups = FILTER_GROUPS[status]
  if (!groups) return rows.filter((row) => row.status === status)
  return rows.filter((row) => groups.includes(requestStatusGroup(row.status)))
}

// Правило линии Этапа 1. Маршруты заявок перешли на requestAccessWhere (lib/access/requests.ts).
export function helpdeskRequestAccessWhere(userId: string, role: string) {
  if (isStaffRole(role)) return {}
  if (role === "LANDLORD") {
    return { premise: { building: { landlordId: userId } } }
  }
  return { authorId: userId, isPlanned: false }
}

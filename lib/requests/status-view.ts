import { getRequestStatusLabel } from "@/lib/labels"

// Как статус заявки выглядит в списках, карточках и канбане. Статусы машины состояний Этапа 2
// (контракт платформы, раздел 7) раскладываются по пяти группам Этапа 1 (ТЗ 4.2): новые, в работе,
// уточнение и ожидание, завершённые, отклонённые. Поэтому фильтры, легенда и колонки остаются
// прежними, а заявка в новом статусе не пропадает из списка и не роняет страницу.
export type RequestStatusGroup = "new" | "in_progress" | "clarification" | "done" | "rejected"

const GROUP_BY_STATUS: Record<string, RequestStatusGroup> = {
  NEW: "new",
  ASSIGNED: "new",
  ACCEPTED: "in_progress",
  IN_PROGRESS: "in_progress",
  RETURNED: "in_progress",
  CLARIFICATION: "clarification",
  PAUSED: "clarification",
  ON_APPROVAL: "clarification",
  DONE: "done",
  REJECTED: "rejected",
  CANCELLED: "rejected",
}

const GROUP_CLASS: Record<RequestStatusGroup, string> = {
  new: "bg-info/10 text-info border-info/20",
  in_progress: "bg-warning/10 text-warning border-warning/20",
  clarification: "bg-brass/10 text-brass border-brass/20",
  done: "bg-success/10 text-success border-success/20",
  rejected: "bg-destructive/10 text-destructive border-destructive/20",
}

/** Закрытые статусы: заявка завершена, отклонена или отменена. Остальные считаются открытыми. */
export const CLOSED_REQUEST_STATUSES = ["DONE", "REJECTED", "CANCELLED"] as const

export function requestStatusGroup(status: string | null | undefined): RequestStatusGroup {
  return GROUP_BY_STATUS[(status ?? "").toUpperCase()] ?? "new"
}

export type RequestStatusView = {
  label: string
  className: string
  group: RequestStatusGroup
  /** Заявка завершена, отклонена или отменена: срок больше не отсчитывается. */
  closed: boolean
}

export function requestStatusView(status: string | null | undefined): RequestStatusView {
  const group = requestStatusGroup(status)
  return {
    label: getRequestStatusLabel(status),
    className: GROUP_CLASS[group],
    group,
    closed: group === "done" || group === "rejected",
  }
}

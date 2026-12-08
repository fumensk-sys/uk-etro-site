import { StatusBadge, type StatusKey } from "@/components/ui/status-badge"
import { taskStage, taskStatusLabel, type TaskStage } from "@/lib/employee/tasks"

const STAGE_TO_STATUS: Record<TaskStage, StatusKey> = {
  new: "new",
  accepted: "accepted",
  progress: "in_progress",
  paused: "paused",
  approval: "approval",
  returned: "returned",
  done: "done",
  closed: "cancelled",
}

export function StatusPill({ status, className }: { status: string; className?: string }) {
  return (
    <StatusBadge
      status={STAGE_TO_STATUS[taskStage(status)]}
      className={className}
    >
      {taskStatusLabel(status)}
    </StatusBadge>
  )
}

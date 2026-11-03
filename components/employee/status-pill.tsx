import { cn } from "@/lib/utils"
import { taskStage, taskStatusLabel, type TaskStage } from "@/lib/employee/tasks"

// Цвета из макета (docs/mockups/employee-cabinet.html), контраст текста ≥ 4.5:1, без жёлтого.
const STAGE_CLASSES: Record<TaskStage, string> = {
  new: "bg-[#e6eef3] text-[#2f5a75]",
  accepted: "bg-[#e1e9dd] text-[#2c4a33]",
  progress: "bg-[#f6e6dc] text-[#9a431c]",
  paused: "bg-[#e9e6dc] text-[#4d5348]",
  approval: "bg-[#efe7f0] text-[#67486f]",
  returned: "bg-[#f8e3e0] text-[#a8231b]",
  done: "bg-[#e0ede3] text-[#2a6439]",
  closed: "bg-muted text-muted-foreground",
}

export function StatusPill({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold before:h-1.5 before:w-1.5 before:rounded-full before:bg-current",
        STAGE_CLASSES[taskStage(status)],
        className,
      )}
    >
      {taskStatusLabel(status)}
    </span>
  )
}

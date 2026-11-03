import { redirect } from "next/navigation"
import { Flag } from "lucide-react"
import { AssignSheet } from "@/components/employee/assign-sheet"
import { StatusPill } from "@/components/employee/status-pill"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { listTeam, managedDepartmentsFor } from "@/lib/employee/team"
import { dueState, dueText, taskNumber } from "@/lib/employee/tasks"
import { cn } from "@/lib/utils"

export const dynamic = "force-dynamic"

export default async function EmployeeTeamPage() {
  const currentUser = await getCurrentUserFromCookies()
  if (!currentUser) redirect("/login?next=/employee/team")

  const departments = await managedDepartmentsFor({ id: currentUser.id, role: currentUser.role })
  const { tasks, members } = await listTeam(departments)
  const now = new Date()
  const unassigned = tasks.filter((task) => !task.assignee).length

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <h1 className="text-lg font-semibold">Задания подразделения</h1>
      </header>
      <main className="flex flex-col gap-3 px-4 py-4">
        {departments.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
            Раздел для руководителя подразделения и замещающего. Вы не руководите подразделением.
          </p>
        ) : (
          <>
            <p className="text-sm font-semibold">
              Активных: {tasks.length}
              {unassigned > 0 && <span className="ml-3 text-destructive">без исполнителя: {unassigned}</span>}
            </p>
            {tasks.length === 0 && <p className="text-sm text-muted-foreground">Активных заданий нет.</p>}
            <ul className="flex flex-col gap-2.5">
              {tasks.map((task) => {
                const due = dueState(task.deadline, now)
                return (
                  <li key={task.id} className="rounded-2xl border border-border bg-card p-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] text-muted-foreground">№ {taskNumber(task.id)}</span>
                      <StatusPill status={task.status} />
                      {task.priority === "HIGH" && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-destructive">
                          <Flag className="h-3.5 w-3.5" aria-hidden />
                          Срочно
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 font-semibold leading-snug">{task.subject}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{task.place}</p>
                    <p className={cn("mt-1 text-sm", due === "overdue" && "font-semibold text-destructive")}>{dueText(task.deadline, now)}</p>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-border pt-2.5">
                      <span className="text-sm">
                        {task.assignee ? task.assignee.name : <span className="font-semibold text-destructive">Исполнитель не назначен</span>}
                      </span>
                      <AssignSheet
                        taskId={task.id}
                        subject={task.subject}
                        currentAssigneeId={task.assignee?.id ?? null}
                        members={members.filter((member) => member.departmentId === task.departmentId)}
                      />
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </main>
    </>
  )
}

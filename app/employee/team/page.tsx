import Link from "next/link"
import { redirect } from "next/navigation"
import { CircleAlert, Flag, PenLine } from "lucide-react"
import { AssignSheet } from "@/components/employee/assign-sheet"
import { ReturnSheet } from "@/components/employee/return-sheet"
import { StatusPill } from "@/components/employee/status-pill"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { DONE_WINDOW_DAYS, listTeam, listTeamDone, managedDepartmentsFor } from "@/lib/employee/team"
import { dueState, dueText, formatDateTime, taskNumber } from "@/lib/employee/tasks"
import { cn } from "@/lib/utils"

export const dynamic = "force-dynamic"

export default async function EmployeeTeamPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const currentUser = await getCurrentUserFromCookies()
  if (!currentUser) redirect("/login?next=/employee/team")

  const view = (await searchParams).view === "done" ? "done" : "active"
  const departments = await managedDepartmentsFor({ id: currentUser.id, role: currentUser.role })
  const now = new Date()

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 px-4 py-3 backdrop-blur-md">
        <h1 className="text-lg font-semibold">Задания подразделения</h1>
        {departments.length > 0 && (
          <nav aria-label="Какие задания показать" className="mt-2 flex gap-2">
            {(
              [
                ["active", "Активные", "/employee/team"],
                ["done", "Выполненные", "/employee/team?view=done"],
              ] as const
            ).map(([key, label, href]) => (
              <Link
                key={key}
                href={href}
                aria-current={view === key ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-10 items-center rounded-full border px-4 text-sm font-medium",
                  view === key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
                )}
              >
                {label}
              </Link>
            ))}
          </nav>
        )}
      </header>
      <main className="flex flex-col gap-3 px-4 py-4">
        {departments.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
            Раздел для руководителя подразделения и замещающего. Вы не руководите подразделением.
          </p>
        ) : view === "done" ? (
          <DoneTasks departments={departments} now={now} />
        ) : (
          <ActiveTasks departments={departments} now={now} />
        )}
      </main>
    </>
  )
}

async function ActiveTasks({ departments, now }: { departments: string[]; now: Date }) {
  const { tasks, members } = await listTeam(departments)
  const unassigned = tasks.filter((task) => !task.assignee).length
  return (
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
            <li key={task.id} className="break-words rounded-2xl border border-border bg-card p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[13px] tabular-nums text-muted-foreground">№ {taskNumber(task.number, task.id)}</span>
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
  )
}

async function DoneTasks({ departments, now }: { departments: string[]; now: Date }) {
  const tasks = await listTeamDone(departments, now)
  const decisions = tasks.filter((task) => task.needsDecision).length
  return (
    <>
      <p className="text-sm font-semibold">
        Выполнено за {DONE_WINDOW_DAYS} дней: {tasks.length}
        {decisions > 0 && <span className="ml-3 text-destructive">без приёмки: {decisions}</span>}
      </p>
      {tasks.length === 0 && <p className="text-sm text-muted-foreground">Выполненных заданий нет.</p>}
      <ul className="flex flex-col gap-2.5">
        {tasks.map((task) => (
          <li key={task.id} data-testid="team-done-item" className={cn("break-words rounded-2xl border bg-card p-3.5", task.needsDecision ? "border-destructive/50" : "border-border")}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[13px] tabular-nums text-muted-foreground">№ {taskNumber(task.number, task.id)}</span>
              <StatusPill status="DONE" />
              {task.needsDecision && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-destructive">
                  <CircleAlert className="h-3.5 w-3.5" aria-hidden />
                  Приёмка не состоялась
                </span>
              )}
            </div>
            <p className="mt-1.5 font-semibold leading-snug">{task.subject}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{task.place}</p>
            <p className="mt-1 text-sm">
              {task.assignee?.name ?? "Исполнитель не указан"} · {formatDateTime(task.completedAt)}
            </p>
            {task.acceptance && <p className="mt-1 text-sm">{task.acceptance}</p>}
            {task.withoutReport && <p className="mt-1 text-sm text-muted-foreground">Закрыто без отчёта о приёмке.</p>}
            {task.comment && <p className="mt-1 whitespace-pre-line break-words text-sm text-muted-foreground">Комментарий: {task.comment}</p>}
            {(task.photosAfter.length > 0 || task.hasSignature) && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {task.photosAfter.slice(0, 4).map((url) => (
                  <a key={url} href={url} target="_blank" rel="noreferrer" className="block h-14 w-14 overflow-hidden rounded-lg bg-muted">
                    {/* Фото «после» из закрытого хранилища: next/image не нужен. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="Фото после выполнения" loading="lazy" className="h-full w-full object-cover" />
                  </a>
                ))}
                {task.photosAfter.length > 4 && <span className="text-xs text-muted-foreground">ещё {task.photosAfter.length - 4}</span>}
                {task.hasSignature && (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <PenLine className="h-3.5 w-3.5" aria-hidden />
                    есть подпись
                  </span>
                )}
              </div>
            )}
            <div className="mt-2.5 flex justify-end border-t border-dashed border-border pt-2.5">
              <ReturnSheet taskId={task.id} subject={task.subject} />
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

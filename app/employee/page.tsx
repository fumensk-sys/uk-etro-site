import Link from "next/link"
import { redirect } from "next/navigation"
import { AlertTriangle, Building2, Clock, Flag, Paperclip, Store } from "lucide-react"
import { StatusPill } from "@/components/employee/status-pill"
import { InstallHint } from "@/components/employee/install-hint"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { cn } from "@/lib/utils"
import { listAssignedTasks } from "@/lib/employee/queries"
import {
  DUE_FILTERS,
  STATE_FILTERS,
  countTasks,
  dueState,
  dueText,
  filterTasks,
  filtersQuery,
  formatToday,
  isActiveStage,
  parseTaskFilters,
  pluralTasks,
  taskNumber,
  taskStage,
} from "@/lib/employee/tasks"

export const dynamic = "force-dynamic"

export default async function EmployeeTasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const currentUser = await getCurrentUserFromCookies()
  if (!currentUser) redirect("/login?next=/employee")

  const filters = parseTaskFilters(await searchParams)
  const now = new Date()
  const tasks = await listAssignedTasks(currentUser.id)
  const counts = countTasks(tasks, now)
  const visible = filterTasks(tasks, filters, now)
  // Фильтры без заданий не показываем, кроме выбранного и «Активные».
  const stateTabs = STATE_FILTERS.filter((item) => item.key === "active" || item.key === filters.state || counts[item.key] > 0)

  return (
    <>
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-primary font-display text-primary-foreground">
          Э
        </span>
        <h1 className="text-lg font-semibold">Мои задания</h1>
      </header>

      <main className="flex flex-col gap-3 px-4 py-4">
        <InstallHint />

        <section aria-label="Сводка">
          <p className="text-sm text-muted-foreground">{formatToday(now)}</p>
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm font-semibold">
            <span>{pluralTasks(counts.active, "активное", "активных", "активных")}</span>
            {counts.overdue > 0 && (
              <span className="text-destructive">{pluralTasks(counts.overdue, "просроченное", "просроченных", "просроченных")}</span>
            )}
            {counts.fresh > 0 && <span className="text-info">{pluralTasks(counts.fresh, "новое", "новых", "новых")}</span>}
          </p>
        </section>

        <nav aria-label="Фильтр по состоянию" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
          <ul className="flex gap-2">
            {stateTabs.map((item) => {
              const active = item.key === filters.state
              return (
                <li key={item.key} className="flex-none">
                  <Link
                    href={`/employee${filtersQuery({ ...filters, state: item.key })}`}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "inline-flex h-10 items-center gap-1.5 rounded-full border px-4 text-sm font-medium",
                      active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground",
                    )}
                  >
                    {item.label}
                    <span className={active ? "opacity-80" : "text-muted-foreground"}>{counts[item.key]}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>

        <nav aria-label="Фильтр по сроку" className="flex gap-0.5 overflow-x-auto rounded-xl bg-muted p-1 [scrollbar-width:none]">
          {DUE_FILTERS.map((item) => {
            const active = item.key === filters.due
            return (
              <Link
                key={item.key}
                href={`/employee${filtersQuery({ ...filters, due: item.key })}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-9 flex-auto items-center justify-center whitespace-nowrap rounded-lg px-2 text-[13px] font-medium",
                  active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
                )}
              >
                {item.label}
              </Link>
            )
          })}
        </nav>

        {visible.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border px-4 py-10 text-center">
            <p className="font-semibold">Заданий нет</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {tasks.length === 0 ? "Когда вам назначат задание, оно появится здесь." : "Измените фильтр, чтобы увидеть другие задания."}
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {visible.map((task) => {
              const active = isActiveStage(taskStage(task.status))
              const due = dueState(task.deadline, now, active)
              return (
                <li key={task.id} data-testid="task-item" className="break-words">
                  <Link
                    href={`/employee/tasks/${task.id}`}
                    className="block rounded-2xl border border-border bg-card p-3.5 shadow-sm transition-colors hover:border-primary/40"
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] text-muted-foreground">№ {taskNumber(task.number)}</span>
                      <StatusPill status={task.status} />
                      {task.priority === "HIGH" && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-destructive">
                          <Flag className="h-3.5 w-3.5" aria-hidden />
                          Срочно
                        </span>
                      )}
                    </span>
                    <span className="mt-1.5 block text-base font-semibold leading-snug">{task.subject}</span>
                    <span className="mt-0.5 block text-sm text-muted-foreground">{task.workType}</span>
                    <span className="mt-2 flex items-start gap-2 text-sm">
                      <Building2 className="mt-0.5 h-4 w-4 flex-none text-muted-foreground" aria-hidden />
                      <span>
                        {task.buildingName}
                        {task.premise && (
                          <>
                            {" "}
                            · {task.floor} эт. · пом. {task.premise}
                          </>
                        )}
                      </span>
                    </span>
                    {task.tenantName && (
                      <span className="mt-1 flex items-start gap-2 text-sm">
                        <Store className="mt-0.5 h-4 w-4 flex-none text-muted-foreground" aria-hidden />
                        <span>{task.tenantName}</span>
                      </span>
                    )}
                    <span className="mt-2.5 flex items-center gap-3 border-t border-dashed border-border pt-2.5 text-sm">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 font-semibold",
                          due === "overdue" && "text-destructive",
                          due === "today" && "text-warning",
                        )}
                      >
                        {due === "overdue" ? <AlertTriangle className="h-4 w-4" aria-hidden /> : <Clock className="h-4 w-4" aria-hidden />}
                        {active ? dueText(task.deadline, now) : "Выполнено"}
                      </span>
                      {task.attachmentCount > 0 && (
                        <span className="ml-auto inline-flex items-center gap-1 text-muted-foreground">
                          <Paperclip className="h-4 w-4" aria-label="Вложения" />
                          {task.attachmentCount}
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </main>
    </>
  )
}

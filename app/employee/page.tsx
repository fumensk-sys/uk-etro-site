import { Suspense } from "react"
import Link from "next/link"
import { redirect } from "next/navigation"
import { AlertTriangle, Building2, Check, ChevronDown, ChevronRight, Clock, Flag, MapPin, MapPinned, Paperclip, Store, Undo2 } from "lucide-react"
import { EmployeeTasksSkeleton } from "@/components/dashboard/page-skeleton"
import { InstallHint } from "@/components/employee/install-hint"
import { PendingUploadsBadge } from "@/components/employee/pending-uploads-badge"
import { StatusPill } from "@/components/employee/status-pill"
import { dueStripeClass, splitPremise } from "@/components/employee/task-parts"
import { InteractiveCard, StaggerList } from "@/components/ui/motion"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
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
  taskNumber,
  taskStage,
  type TaskFilters,
} from "@/lib/employee/tasks"
import { cn } from "@/lib/utils"

export const dynamic = "force-dynamic"

const HEADLINE_STATES = ["active", "new"]
const FOCUS = "focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"

function href(filters: TaskFilters) {
  return `/employee${filtersQuery(filters)}`
}

export default async function EmployeeTasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const currentUser = await getCurrentUserFromCookies()
  if (!currentUser) redirect("/login?next=/employee")

  const filters = parseTaskFilters(await searchParams)

  // Локальный Suspense вместо app/employee/loading.tsx, чтобы дочерний /employee/tasks/[id]
  // отдавал честный HTTP 404 на чужое задание без стриминга 200 OK.
  return (
    <Suspense fallback={<EmployeeTasksSkeleton />}>
      <EmployeeTasksBody userId={currentUser.id} filters={filters} />
    </Suspense>
  )
}

async function EmployeeTasksBody({ userId, filters }: { userId: string; filters: TaskFilters }) {
  const now = new Date()
  const tasks = await listAssignedTasks(userId)
  const counts = countTasks(tasks, now)
  const visible = filterTasks(tasks, filters, now)

  // Остальные статусы — под «Другие статусы»: только с заданиями и выбранный.
  const extraStates = STATE_FILTERS.filter(
    (item) => !HEADLINE_STATES.includes(item.key) && (counts[item.key] > 0 || item.key === filters.state),
  )
  const extraSelected = extraStates.find((item) => item.key === filters.state)

  // Плитки — единственный фильтр по статусу. «Просрочено» — это статус «Активные» со сроком «Просрочено»,
  // поэтому «Активные» подсвечены, только когда срок не сужен.
  const tiles = [
    {
      key: "active",
      label: "Активные",
      value: counts.active,
      to: href({ state: "active", due: "any" }),
      selected: filters.state === "active" && filters.due === "any",
      icon: null,
      tone: "text-foreground",
      selectedClass: "border-primary bg-primary text-primary-foreground",
    },
    {
      key: "overdue",
      label: "Просрочено",
      value: counts.overdue,
      to: href({ state: "active", due: "overdue" }),
      selected: filters.state === "active" && filters.due === "overdue",
      icon: AlertTriangle,
      tone: counts.overdue > 0 ? "text-destructive" : "text-foreground",
      selectedClass: "border-destructive bg-destructive text-destructive-foreground",
    },
    {
      key: "new",
      label: "Новые",
      value: counts.fresh,
      to: href({ state: "new", due: "any" }),
      selected: filters.state === "new",
      icon: null,
      tone: counts.fresh > 0 ? "text-info" : "text-foreground",
      selectedClass: "border-info bg-info text-white",
    },
  ] as const

  return (
    <>
      <header className="sticky top-0 z-30 flex min-h-14 items-center gap-3 border-b border-border bg-background/90 px-4 py-2 backdrop-blur-md">
        <span className="flex size-9 flex-none items-center justify-center rounded-full bg-primary font-display text-primary-foreground" aria-hidden>
          Э
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold leading-tight">Мои задания</h1>
          <p className="text-sm leading-tight text-muted-foreground">{formatToday(now)}</p>
        </div>
        <PendingUploadsBadge className="shrink-0" />
      </header>

      <main className="flex flex-col gap-3 px-4 py-3">
        <InstallHint />

        <section aria-label="Фильтры" className="flex flex-col gap-3">
          <div>
            <p id="filter-state" className="mb-1.5 text-sm font-medium text-muted-foreground">
              Статус
            </p>
            <nav aria-labelledby="filter-state">
              <ul className="flex flex-wrap gap-2">
                {tiles.map((item) => {
                  const Icon = item.icon
                  return (
                    <li key={item.key} className="min-w-0 flex-1 basis-[6.25rem]">
                      <InteractiveCard asChild>
                        <Link
                          href={item.to}
                          aria-current={item.selected ? "true" : undefined}
                          data-testid={`summary-${item.key}`}
                          className={cn(
                            "flex min-h-[4.5rem] flex-col justify-between rounded-xl border px-3 py-2 shadow-sm",
                            FOCUS,
                            item.selected ? item.selectedClass : "border-border bg-card",
                          )}
                        >
                          <span className={cn("flex items-center gap-1.5 text-2xl font-semibold leading-none tabular-nums", !item.selected && item.tone)}>
                            {Icon && item.value > 0 && <Icon className="size-5" aria-hidden />}
                            {item.value}
                          </span>
                          <span className={cn("text-sm font-medium leading-tight", !item.selected && "text-muted-foreground")}>{item.label}</span>
                        </Link>
                      </InteractiveCard>
                    </li>
                  )
                })}
              </ul>
            </nav>
          </div>

          {extraStates.length > 0 && (
            <details open={Boolean(extraSelected)} className="group rounded-xl border border-border bg-card">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-base font-medium [&::-webkit-details-marker]:hidden">
                <span>{extraSelected ? `Статус: ${extraSelected.label}` : "Другие статусы"}</span>
                <ChevronDown className="size-5 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <ul className="flex flex-wrap gap-2 border-t border-border p-3">
                {extraStates.map((item) => {
                  const active = item.key === filters.state
                  return (
                    <li key={item.key}>
                      <Link
                        href={href({ ...filters, state: item.key })}
                        aria-current={active ? "true" : undefined}
                        className={cn(
                          "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-base font-medium",
                          FOCUS,
                          active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
                        )}
                      >
                        {item.label}
                        <span className={cn("text-sm tabular-nums", active ? "opacity-90" : "text-muted-foreground")}>{counts[item.key]}</span>
                      </Link>
                    </li>
                  )
                })}
                <li>
                  <Link
                    href={href({ state: "active", due: filters.due })}
                    className={cn("inline-flex min-h-11 items-center rounded-full px-4 text-base font-medium text-primary underline underline-offset-4", FOCUS)}
                  >
                    Показать активные
                  </Link>
                </li>
              </ul>
            </details>
          )}

          <div>
            <p id="filter-due" className="mb-1.5 text-sm font-medium text-muted-foreground">
              Срок
            </p>
            <nav aria-labelledby="filter-due" className="flex gap-1 rounded-xl bg-muted p-1">
              {DUE_FILTERS.map((item) => {
                const active = item.key === filters.due
                return (
                  <Link
                    key={item.key}
                    href={href({ ...filters, due: item.key })}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "flex min-h-11 min-w-0 flex-auto items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 text-center text-sm leading-tight",
                      FOCUS,
                      active ? "bg-card font-semibold text-foreground shadow-sm ring-1 ring-border" : "font-medium text-muted-foreground",
                    )}
                  >
                    {active && <Check className="size-4 flex-none" aria-hidden />}
                    {item.label}
                  </Link>
                )
              })}
            </nav>
          </div>
        </section>

        {visible.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center">
            <p className="text-lg font-semibold">Заданий нет</p>
            <p className="mt-1 text-base text-muted-foreground">
              {tasks.length === 0 ? "Когда вам назначат задание, оно появится здесь." : "По выбранному фильтру заданий нет."}
            </p>
            {tasks.length > 0 && (
              <Link
                href="/employee"
                className="mt-4 inline-flex min-h-11 items-center justify-center rounded-full border border-border bg-background px-5 text-base font-medium"
              >
                Сбросить фильтры
              </Link>
            )}
          </div>
        ) : (
          <StaggerList as="ul" trigger="mount" className="flex flex-col gap-2">
            {visible.map((task) => {
              const active = isActiveStage(taskStage(task.status))
              const due = dueState(task.deadline, now, active)
              const external = task.isExternal
              const place = splitPremise(task.premise)
              return (
                <InteractiveCard asChild key={task.id}>
                <li data-testid="task-item" className="relative break-words overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                  <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", dueStripeClass(due))} />
                  <Link
                    href={`/employee/tasks/${task.id}`}
                    className="block py-3 pl-5 pr-4 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    {task.status === "RETURNED" && (
                      <span className="mb-1.5 flex items-center gap-2 text-base font-semibold text-destructive">
                        <Undo2 className="size-4 flex-none" aria-hidden />
                        Вернули на доработку
                      </span>
                    )}
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-mono text-sm tabular-nums text-muted-foreground">№ {taskNumber(task.number)}</span>
                      <StatusPill status={task.status} className="px-2.5 py-0.5 text-sm" />
                      {task.priority === "HIGH" && (
                        <span className="inline-flex items-center gap-1 text-sm font-semibold text-destructive">
                          <Flag className="size-4" aria-hidden />
                          Срочно
                        </span>
                      )}
                    </span>
                    <span className="mt-1.5 block text-base font-semibold leading-snug">{task.subject}</span>
                    <span className="block text-sm text-muted-foreground">{task.workType}</span>

                    <span className="mt-2 flex flex-col gap-1 text-base">
                      {external ? (
                        <>
                          <span className="inline-flex w-fit items-center gap-1.5 rounded-md bg-info/10 px-2 py-0.5 text-sm font-semibold text-info">
                            <MapPinned className="size-4" aria-hidden />
                            Внешний объект
                          </span>
                          <span className="flex items-start gap-2">
                            <MapPin className="mt-1 size-4 flex-none text-muted-foreground" aria-hidden />
                            <span>{task.buildingName || "Адрес не указан"}</span>
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="flex items-start gap-2">
                            <Building2 className="mt-1 size-4 flex-none text-muted-foreground" aria-hidden />
                            <span>
                              <span className="font-medium">{task.buildingName}</span>
                              <span className="text-muted-foreground">
                                {" · "}
                                {task.floor} эт. · пом. {place.number}
                                {place.title && ` · ${place.title}`}
                              </span>
                            </span>
                          </span>
                          {task.tenantName && (
                            <span className="flex items-start gap-2 text-sm text-muted-foreground">
                              <Store className="mt-0.5 size-4 flex-none" aria-hidden />
                              <span>{task.tenantName}</span>
                            </span>
                          )}
                        </>
                      )}
                    </span>

                    <span className="mt-2.5 flex items-center gap-3 border-t border-dashed border-border pt-2.5 text-base">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 font-semibold tabular-nums",
                          due === "overdue" && "text-destructive",
                          due === "today" && "text-warning",
                        )}
                      >
                        {due === "overdue" ? <AlertTriangle className="size-4" aria-hidden /> : <Clock className="size-4" aria-hidden />}
                        {active ? dueText(task.deadline, now) : "Выполнено"}
                      </span>
                      {task.attachmentCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                          <Paperclip className="size-4" aria-label="Вложения" />
                          {task.attachmentCount}
                        </span>
                      )}
                      <ChevronRight className="ml-auto size-5 flex-none text-muted-foreground" aria-hidden />
                    </span>
                  </Link>
                </li>
                </InteractiveCard>
              )
            })}
          </StaggerList>
        )}
      </main>
    </>
  )
}

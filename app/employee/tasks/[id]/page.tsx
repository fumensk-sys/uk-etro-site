import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { ArrowLeft, Building2, CalendarClock, Flag, MapPin, Paperclip, Phone, Store, UserRound } from "lucide-react"
import { StatusPill } from "@/components/employee/status-pill"
import { TaskActions } from "@/components/employee/task-actions"
import { availableActions } from "@/lib/employee/actions"
import { registerTaskView } from "@/lib/employee/view"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { cn } from "@/lib/utils"
import { getAssignedTask } from "@/lib/employee/queries"
import { dueState, dueText, formatDateTime, isActiveStage, taskNumber, taskStage } from "@/lib/employee/tasks"

export const dynamic = "force-dynamic"

function Row({ icon: Icon, label, children }: { icon: React.ElementType; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2.5">
      <Icon className="mt-0.5 h-5 w-5 flex-none text-muted-foreground" aria-hidden />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-0.5 break-words">{children}</dd>
      </div>
    </div>
  )
}

export default async function EmployeeTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const currentUser = await getCurrentUserFromCookies()
  if (!currentUser) redirect(`/login?next=/employee/tasks/${encodeURIComponent(id)}`)

  // Чужая или несуществующая заявка — 404: не раскрываем, что она есть.
  const task = await getAssignedTask(currentUser.id, id)
  if (!task) notFound()

  await registerTaskView(task.id, { id: currentUser.id, role: currentUser.role, departmentId: currentUser.departmentId ?? null })

  const now = new Date()
  const active = isActiveStage(taskStage(task.status))
  const due = dueState(task.deadline, now, active)
  const actions = availableActions(task.status)
  const photoNeeds = [
    task.photoRule?.photosBeforeRequired ? "до начала работ" : null,
    task.photoRule?.photosAfterRequired ? "после выполнения" : null,
  ].filter(Boolean)

  return (
    <>
      <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-border bg-background/95 px-2 py-2 backdrop-blur">
        <Link href="/employee" className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-muted" aria-label="К списку заданий">
          <ArrowLeft className="h-5 w-5" aria-hidden />
        </Link>
        <p className="text-base font-semibold">Задание № {taskNumber(task.number)}</p>
      </header>

      <main data-testid="task-card" data-status={task.status} className="flex flex-col gap-4 px-4 py-4">
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={task.status} />
            {task.priority === "HIGH" && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-destructive">
                <Flag className="h-3.5 w-3.5" aria-hidden />
                Срочно
              </span>
            )}
            {task.isPlanned && <span className="text-xs text-muted-foreground">Плановая задача</span>}
          </div>
          <h1 className="text-xl font-semibold leading-snug">{task.subject}</h1>
          <p className="text-sm text-muted-foreground">{task.workType}</p>
          <p
            className={cn(
              "inline-flex items-center gap-2 self-start rounded-xl bg-muted px-3 py-2 text-sm font-semibold",
              due === "overdue" && "bg-destructive/10 text-destructive",
              due === "today" && "text-warning",
            )}
          >
            <CalendarClock className="h-4 w-4" aria-hidden />
            {active ? dueText(task.deadline, now) : "Выполнено"}
          </p>
        </section>

        <section aria-labelledby="where" className="rounded-2xl border border-border bg-card px-4 py-1">
          <h2 id="where" className="sr-only">Объект и контакты</h2>
          <dl className="divide-y divide-border">
            <Row icon={Building2} label="Здание">
              {task.building.name}
              <span className="block text-sm text-muted-foreground">{task.building.address}</span>
            </Row>
            {task.premise && (
              <Row icon={MapPin} label="Этаж и помещение">
                {task.floor} этаж · пом. {task.premise}
              </Row>
            )}
            {task.tenant && (
              <Row icon={Store} label="Арендатор">
                {task.tenant.company || task.tenant.name}
              </Row>
            )}
            <Row icon={UserRound} label="Контакт на объекте">
              {task.author ? (
                <>
                  {task.author.name || "Автор заявки"}
                  {task.author.phone && (
                    <a href={`tel:${task.author.phone.replace(/[^\d+]/g, "")}`} className="mt-1 flex items-center gap-1.5 font-semibold text-primary">
                      <Phone className="h-4 w-4" aria-hidden />
                      {task.author.phone}
                    </a>
                  )}
                </>
              ) : (
                <span className="text-muted-foreground">Не указан</span>
              )}
            </Row>
          </dl>
        </section>

        <section aria-labelledby="desc">
          <h2 id="desc" className="text-sm font-semibold text-muted-foreground">Описание</h2>
          <p className="mt-1.5 whitespace-pre-line">{task.description || "Без описания"}</p>
        </section>

        {task.attachments.length > 0 && (
          <section aria-labelledby="files">
            <h2 id="files" className="text-sm font-semibold text-muted-foreground">Фото и вложения от заявителя</h2>
            <ul className="mt-1.5 flex flex-col gap-1.5">
              {task.attachments.map((file) => (
                <li key={file.id}>
                  <a href={file.url} className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-sm">
                    <Paperclip className="h-4 w-4 flex-none text-muted-foreground" aria-hidden />
                    <span className="min-w-0 truncate">{file.fileName}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="photos" className="rounded-2xl border border-dashed border-border p-4">
          <h2 id="photos" className="text-sm font-semibold">Фотоотчёт</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {photoNeeds.length > 0 ? `Обязательные фото: ${photoNeeds.join(" и ")}.` : "Фото по этому виду работ не обязательны."}{" "}
            Загрузка фото с камеры появится в следующей версии кабинета.
          </p>
        </section>

        <section aria-labelledby="history">
          <h2 id="history" className="text-sm font-semibold text-muted-foreground">История</h2>
          <ol className="mt-1.5 flex flex-col gap-3 border-l-2 border-border pl-4">
            <li>
              <p className="text-sm font-medium">Заявка создана</p>
              <p className="text-xs text-muted-foreground">{formatDateTime(task.createdAt)}</p>
            </li>
            {task.comments.map((comment) => (
              <li key={comment.id}>
                <p className="text-sm">{comment.text}</p>
                <p className="text-xs text-muted-foreground">
                  {comment.author} · {formatDateTime(comment.at)}
                </p>
              </li>
            ))}
          </ol>
        </section>
        <TaskActions
          taskId={task.id}
          actions={actions}
          completionHint={photoNeeds.length > 0 ? `Без фото ${photoNeeds.join(" и ")} задание не завершить.` : undefined}
        />
      </main>
    </>
  )
}

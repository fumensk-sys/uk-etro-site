import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { ArrowLeft, Building2, CalendarClock, CircleAlert, Flag, MapPin, Paperclip, Phone, Store, Undo2, UserRound, Wallet } from "lucide-react"
import { PhotoReport } from "@/components/employee/photo-report"
import { StatusPill } from "@/components/employee/status-pill"
import { TaskActions } from "@/components/employee/task-actions"
import { availableActions } from "@/lib/employee/actions"
import { canChangePhotos } from "@/lib/employee/photos"
import { registerTaskView } from "@/lib/employee/view"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { cn } from "@/lib/utils"
import { getAssignedTask } from "@/lib/employee/queries"
import { dueState, dueText, formatDateTime, isActiveStage, taskNumber, taskStage } from "@/lib/employee/tasks"

export const dynamic = "force-dynamic"

function Row({ icon: Icon, label, testId, children }: { icon: React.ElementType; label: string; testId?: string; children: React.ReactNode }) {
  return (
    <div data-testid={testId} className="flex items-start gap-3 py-2.5">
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

  // Просмотр пишется до чтения карточки, чтобы он был в истории уже при первом открытии. Чужую заявку
  // платформа не отмечает (просмотр — только исполнителя), сбой записи карточку не закрывает.
  await registerTaskView(id, { id: currentUser.id, role: currentUser.role, departmentId: currentUser.departmentId ?? null })

  // Чужая или несуществующая заявка — 404: не раскрываем, что она есть.
  const task = await getAssignedTask(currentUser.id, id)
  if (!task) notFound()

  const now = new Date()
  const active = isActiveStage(taskStage(task.status))
  const due = dueState(task.deadline, now, active)
  const actions = availableActions(task.status, { paidWorkPending: task.paidWork?.blocksWork })
  const mine = (photo: { id: string; url: string; uploadedById: string | null }) => ({
    id: photo.id,
    url: photo.url,
    mine: photo.uploadedById === currentUser.id,
  })
  const photoNeeds = [
    task.photoRule?.photosBeforeRequired ? "до начала работ" : null,
    task.photoRule?.photosAfterRequired ? "после выполнения" : null,
  ].filter(Boolean)
  // После возврата на доработку нужно новое фото «после» (решение PM 06.11): прежние остаются в отчёте.
  const reworkSince = task.reworkSince
  const freshAfter = reworkSince ? task.photos.after.filter((photo) => photo.createdAt > reworkSince).length : null
  const completionHint = [
    photoNeeds.length > 0 ? `Без фото ${photoNeeds.join(" и ")} задание не завершить.` : null,
    reworkSince ? "После возврата на доработку нужно новое фото «после»." : null,
  ]
    .filter(Boolean)
    .join(" ")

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
          <h1 className="text-xl font-semibold leading-snug break-words">{task.subject}</h1>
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
            {task.external ? (
              <>
                <Row icon={MapPin} label="Адрес" testId="task-external-address">
                  {task.external.address || "Адрес не указан"}
                  <span className="mt-1 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Внешний объект</span>
                </Row>
                {task.external.note && (
                  <Row icon={Building2} label="Уточнение">
                    {task.external.note}
                  </Row>
                )}
              </>
            ) : (
              <>
                <Row icon={Building2} label="Здание" testId="task-building">
                  {task.building.name}
                  <span className="block text-sm text-muted-foreground">{task.building.address}</span>
                </Row>
                {task.premise && (
                  <Row icon={MapPin} label="Этаж и помещение" testId="task-place">
                    {task.floor} этаж · пом. {task.premise}
                  </Row>
                )}
              </>
            )}
            {task.customer && (
              <Row icon={Store} label={task.customer.label} testId="task-customer">
                {task.customer.name}
              </Row>
            )}
            <Row icon={UserRound} label="Контакт на объекте" testId="task-contact">
              {task.contact ? (
                <>
                  {task.contact.name || "Контакт заявителя"}
                  {task.contact.phone && (
                    <a href={`tel:${task.contact.phone.replace(/[^\d+]/g, "")}`} className="mt-1 flex items-center gap-1.5 font-semibold text-primary">
                      <Phone className="h-4 w-4" aria-hidden />
                      {task.contact.phone}
                    </a>
                  )}
                </>
              ) : (
                <span className="text-muted-foreground">Не указан</span>
              )}
            </Row>
          </dl>
        </section>

        {task.returnReason && (
          <section aria-labelledby="returned" data-testid="task-return-reason" className="rounded-2xl border border-destructive/40 bg-destructive/5 px-4 py-3">
            <h2 id="returned" className="flex items-center gap-2 text-sm font-semibold text-destructive">
              <Undo2 className="h-4 w-4" aria-hidden />
              Возвращено на доработку
            </h2>
            <p className="mt-1 whitespace-pre-line break-words text-sm">{task.returnReason}</p>
          </section>
        )}

        {task.paidWork && (
          <section aria-labelledby="paid" data-testid="task-paid-work" className="rounded-2xl border border-border bg-card px-4 py-3">
            <h2 id="paid" className="flex items-center gap-2 text-sm font-semibold">
              <Wallet className="h-4 w-4 text-muted-foreground" aria-hidden />
              Платные работы: {task.paidWork.label.toLowerCase()}
            </h2>
            {task.paidWork.decidedAt && (
              <p className="mt-1 text-sm text-muted-foreground">Решение от {formatDateTime(new Date(task.paidWork.decidedAt))}</p>
            )}
            {task.paidWork.conditions && <p className="mt-1.5 whitespace-pre-line break-words text-sm">Условия: {task.paidWork.conditions}</p>}
            {task.paidWork.declineReason && (
              <p className="mt-1.5 whitespace-pre-line break-words text-sm">
                Причина отказа: {task.paidWork.declineReason}. Платную часть не выполняйте, работы по договору — как обычно.
              </p>
            )}
            {task.paidWork.blocksWork && (
              <p className="mt-1.5 flex items-start gap-1.5 text-sm font-medium text-destructive">
                <CircleAlert className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
                Начинать, возобновлять и завершать работы можно после решения договорного отдела.
              </p>
            )}
          </section>
        )}

        <section aria-labelledby="desc">
          <h2 id="desc" className="text-sm font-semibold text-muted-foreground">Описание</h2>
          <p className="mt-1.5 whitespace-pre-line break-words">{task.description || "Без описания"}</p>
        </section>

        {task.attachments.length > 0 && (
          <section aria-labelledby="files">
            <h2 id="files" className="text-sm font-semibold text-muted-foreground">Фото и вложения от заявителя</h2>
            {task.attachments.some((file) => file.kind === "image") && (
              <ul className="mt-1.5 grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">
                {task.attachments
                  .filter((file) => file.kind === "image")
                  .map((file) => (
                    <li key={file.id} className="aspect-square overflow-hidden rounded-xl bg-muted">
                      <a href={file.url} target="_blank" rel="noreferrer" className="block h-full w-full">
                        {/* Вложение отдаёт закрытый маршрут заявки: next/image здесь не нужен. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={file.url} alt={file.fileName} loading="lazy" className="h-full w-full object-cover" />
                      </a>
                    </li>
                  ))}
              </ul>
            )}
            <ul className="mt-1.5 flex flex-col gap-1.5">
              {task.attachments
                .filter((file) => file.kind === "document")
                .map((file) => (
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

        <PhotoReport
          taskId={task.id}
          editable={canChangePhotos(task.status)}
          required={{ before: Boolean(task.photoRule?.photosBeforeRequired), after: Boolean(task.photoRule?.photosAfterRequired) }}
          photos={{ before: task.photos.before.map(mine), after: task.photos.after.map(mine) }}
          freshAfter={freshAfter}
        />

        {task.status === "DONE" && task.result && (
          <section aria-labelledby="result" data-testid="task-result" className="rounded-2xl border border-border bg-card px-4 py-3">
            <h2 id="result" className="text-sm font-semibold">
              Результат
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">Выполнено {formatDateTime(task.result.completedAt)}</p>
            {task.result.text && <p className="mt-1.5 break-words text-sm">{task.result.text}</p>}
            {task.result.acceptance && task.result.acceptance !== "ACCEPTED" && (
              <p className="mt-1.5 text-sm text-muted-foreground">Результат передан руководителю подразделения.</p>
            )}
            {task.result.comment && <p className="mt-1.5 whitespace-pre-line break-words text-sm">Комментарий: {task.result.comment}</p>}
            {task.result.signatureUrl && (
              // Подпись хранится картинкой на белом фоне: показываем как есть при любой теме.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={task.result.signatureUrl} alt="Подпись принимающего" className="mt-2 h-24 w-auto rounded-lg border border-border bg-white" />
            )}
          </section>
        )}

        <section aria-labelledby="history">
          <h2 id="history" className="text-sm font-semibold text-muted-foreground">История</h2>
          <ol data-testid="task-history" className="mt-1.5 flex flex-col gap-3 border-l-2 border-border pl-4">
            {task.history.map((item) => (
              <li key={item.id} data-kind={item.kind} data-action={item.action} className="min-w-0">
                <p className={cn("break-words text-sm", item.kind === "view" ? "text-muted-foreground" : "font-medium")}>{item.title}</p>
                {item.detail && <p className="whitespace-pre-line break-words text-sm">{item.detail}</p>}
                <p className="text-xs text-muted-foreground">
                  {item.actor ? `${item.actor} · ` : ""}
                  {formatDateTime(item.at)}
                </p>
              </li>
            ))}
          </ol>
        </section>
        <TaskActions
          taskId={task.id}
          actions={actions}
          photoRule={task.photoRule}
          photoCounts={{ before: task.photos.before.length, after: task.photos.after.length, freshAfter }}
          completionHint={completionHint || undefined}
        />
      </main>
    </>
  )
}

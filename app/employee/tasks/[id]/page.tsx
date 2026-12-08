import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarClock,
  CircleAlert,
  Flag,
  History,
  MapPin,
  MapPinned,
  Paperclip,
  Phone,
  Undo2,
  UserRound,
  Wallet,
} from "lucide-react"
import { PendingUploadsBadge } from "@/components/employee/pending-uploads-badge"
import { PhotoReport, type PhotoPhase } from "@/components/employee/photo-report"
import { StatusPill } from "@/components/employee/status-pill"
import { TaskActions } from "@/components/employee/task-actions"
import { dueStripeClass, formatPhoneRu, splitPremise } from "@/components/employee/task-parts"
import { Button } from "@/components/ui/button"
import { availableActions } from "@/lib/employee/actions"
import { canChangePhotos } from "@/lib/employee/photos"
import { registerTaskView } from "@/lib/employee/view"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { cn } from "@/lib/utils"
import { getAssignedTask } from "@/lib/employee/queries"
import { dueState, dueText, formatDateTime, isActiveStage, taskNumber, taskStage } from "@/lib/employee/tasks"

export const dynamic = "force-dynamic"

const CONTACT_SOURCE: Record<"inquiry" | "author" | "tenant", string> = {
  inquiry: "Обращение",
  author: "Автор заявки",
  tenant: "Арендатор",
}

function Block({
  id,
  title,
  icon: Icon,
  testId,
  children,
}: {
  id: string
  title: string
  icon?: React.ElementType
  testId?: string
  children: React.ReactNode
}) {
  return (
    <section aria-labelledby={id} data-testid={testId} className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <h2 id={id} className="flex items-center gap-2 text-lg font-semibold">
        {Icon && <Icon className="size-5 flex-none text-muted-foreground" aria-hidden />}
        {title}
      </h2>
      {children}
    </section>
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
  const mine = (photo: { id: string; url: string; thumbnailUrl: string; uploadedById: string | null }) => ({
    id: photo.id,
    url: photo.url,
    thumbnailUrl: photo.thumbnailUrl,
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
  const photoPhase: PhotoPhase = canChangePhotos(task.status) ? "active" : ["ASSIGNED", "NEW"].includes(task.status) ? "before-accept" : "closed"
  const place = splitPremise(task.premise)
  const phone = task.contact?.phone ? task.contact.phone.replace(/[^\d+]/g, "") : ""
  const photosMissing =
    (Boolean(task.photoRule?.photosBeforeRequired) && task.photos.before.length === 0) ||
    (freshAfter !== null ? freshAfter === 0 : Boolean(task.photoRule?.photosAfterRequired) && task.photos.after.length === 0)

  // Текущий шаг таймлайна — последнее событие, не считая просмотров карточки.
  const currentStep = task.history.reduce((found, item, index) => (item.kind === "view" ? found : index), task.history.length - 1)

  const nextStep: { prefix?: string; text: string } | null = (() => {
    switch (task.status) {
      case "ASSIGNED":
      case "NEW":
        return { prefix: "Следующий шаг:", text: "принять задание." }
      case "ACCEPTED":
        return { prefix: "Следующий шаг:", text: "начать работу." }
      case "RETURNED":
        return { prefix: "Следующий шаг:", text: "начать работу и исправить замечания." }
      case "IN_PROGRESS":
        return { prefix: "Следующий шаг:", text: photosMissing ? "добавить фото и завершить." : "завершить работу." }
      case "PAUSED":
      case "CLARIFICATION":
        return { text: "Работа приостановлена. Возобновите её, когда сможете продолжить." }
      case "ON_APPROVAL":
        return { text: "Платные работы на согласовании в договорном отделе. До решения они не выполняются." }
      case "DONE":
        return { text: "Задание выполнено. Ничего делать не нужно." }
      default:
        return null
    }
  })()

  return (
    <>
      <header className="sticky top-0 z-30 flex min-h-14 items-center gap-1 border-b border-border bg-background/90 px-2 py-1.5 backdrop-blur-md">
        <Link
          href="/employee"
          className="inline-flex size-11 flex-none items-center justify-center rounded-full hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          aria-label="К списку заданий"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <p className="flex-1 truncate text-base font-semibold tabular-nums">Задание № {taskNumber(task.number)}</p>
        <PendingUploadsBadge className="mr-1 shrink-0" />
        <StatusPill status={task.status} className="mr-2 flex-none px-2.5 py-0.5 text-sm" />
      </header>

      <main data-testid="task-card" data-status={task.status} className="flex flex-col gap-3 px-4 py-3">
        <section aria-label="Задание" className="relative overflow-hidden rounded-xl border border-border bg-card py-4 pl-5 pr-4 shadow-sm">
          <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", dueStripeClass(due))} />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            {task.priority === "HIGH" && (
              <span className="inline-flex items-center gap-1 font-semibold text-destructive">
                <Flag className="size-4" aria-hidden />
                Срочно
              </span>
            )}
            {task.isPlanned && <span className="text-muted-foreground">Плановая задача</span>}
            <span className="text-muted-foreground">{task.workType}</span>
          </div>
          <h1 className="mt-1.5 break-words text-xl font-semibold leading-snug">{task.subject}</h1>
          <p
            className={cn(
              "mt-3 flex items-center gap-2 rounded-lg bg-muted px-3 py-2.5 text-base font-semibold tabular-nums",
              due === "overdue" && "bg-destructive/10 text-destructive",
              due === "today" && "bg-warning/10 text-warning",
            )}
          >
            <CalendarClock className="size-5 flex-none" aria-hidden />
            <span>
              <span className="block text-sm font-medium opacity-90">Срок исполнения</span>
              {active ? dueText(task.deadline, now) : "Выполнено"}
            </span>
          </p>
          {nextStep && (
            <p data-testid="task-next-step" className="mt-3 flex items-start gap-2 text-base">
              <ArrowRight className="mt-1 size-4 flex-none text-muted-foreground" aria-hidden />
              <span>
                {nextStep.prefix && <span className="font-semibold">{nextStep.prefix} </span>}
                {nextStep.text}
              </span>
            </p>
          )}
        </section>

        {(task.returnReason || task.status === "RETURNED") && (
          <section aria-labelledby="returned" data-testid="task-return-reason" className="rounded-xl border-2 border-destructive bg-destructive/5 p-4">
            <h2 id="returned" className="flex items-center gap-2 text-lg font-semibold text-destructive">
              <Undo2 className="size-5 flex-none" aria-hidden />
              Возвращено на доработку
            </h2>
            <p className="mt-2 whitespace-pre-line break-words text-base">{task.returnReason ?? "Причина возврата в истории не указана. Уточните у руководителя."}</p>
            <p className="mt-2 border-t border-destructive/30 pt-2 text-base font-medium">
              Что сделать: нажмите «Начать работу», исправьте замечания и снимите новое фото «после».
            </p>
          </section>
        )}

        {task.paidWork && (
          <Block id="paid" title={`Платные работы: ${task.paidWork.label.toLowerCase()}`} icon={Wallet} testId="task-paid-work">
            {task.paidWork.decidedAt && <p className="mt-1 text-base text-muted-foreground">Решение от {formatDateTime(new Date(task.paidWork.decidedAt))}</p>}
            {task.paidWork.conditions && <p className="mt-1.5 whitespace-pre-line break-words text-base">Условия: {task.paidWork.conditions}</p>}
            {task.paidWork.declineReason && (
              <p className="mt-1.5 whitespace-pre-line break-words text-base">
                Причина отказа: {task.paidWork.declineReason}. Платную часть не выполняйте, работы по договору — как обычно.
              </p>
            )}
            {task.paidWork.blocksWork && (
              <p className="mt-1.5 flex items-start gap-2 text-base font-medium text-destructive">
                <CircleAlert className="mt-1 size-4 flex-none" aria-hidden />
                Начинать, возобновлять и завершать работы можно после решения договорного отдела.
              </p>
            )}
          </Block>
        )}

        <Block id="where" title="Объект" icon={task.external ? MapPinned : Building2}>
          <dl className="mt-2 flex flex-col gap-3">
            {task.external ? (
              <>
                <div data-testid="task-external-address">
                  <dt className="inline-flex items-center gap-1.5 rounded-md bg-info/10 px-2 py-0.5 text-sm font-semibold text-info">
                    <MapPinned className="size-4" aria-hidden />
                    Внешний объект
                  </dt>
                  <dd className="mt-2 break-words text-lg font-semibold leading-snug">{task.external.address || "Адрес не указан"}</dd>
                </div>
                {task.external.note && (
                  <div>
                    <dt className="text-sm text-muted-foreground">Уточнение</dt>
                    <dd className="break-words text-base">{task.external.note}</dd>
                  </div>
                )}
              </>
            ) : (
              <>
                <div data-testid="task-building">
                  <dt className="text-sm text-muted-foreground">Здание</dt>
                  <dd className="break-words text-lg font-semibold leading-snug">
                    {task.building.name}
                    <span className="mt-0.5 flex items-start gap-1.5 text-base font-normal text-muted-foreground">
                      <MapPin className="mt-1 size-4 flex-none" aria-hidden />
                      {task.building.address}
                    </span>
                  </dd>
                </div>
                {task.premise && (
                  <div data-testid="task-place" className="rounded-lg bg-muted px-3 py-2">
                    <dt className="text-sm text-muted-foreground">Этаж и помещение</dt>
                    <dd className="break-words text-lg font-semibold">
                      {task.floor} этаж · пом. {place.number}
                      {place.title && <span className="block text-sm font-normal text-muted-foreground">{place.title}</span>}
                    </dd>
                  </div>
                )}
              </>
            )}
            {task.customer && (
              <div data-testid="task-customer" className="border-t border-border pt-3">
                <dt className="text-sm text-muted-foreground">{task.customer.label}</dt>
                <dd className="break-words text-base font-medium">{task.customer.name}</dd>
              </div>
            )}
          </dl>
        </Block>

        <Block id="contact" title="Контакт на объекте" icon={UserRound} testId="task-contact">
          {task.contact ? (
            <>
              <p className="mt-1 text-sm text-muted-foreground">Принимает работу на объекте · {CONTACT_SOURCE[task.contact.source]}</p>
              <p className="mt-2 break-words text-lg font-semibold leading-snug">{task.contact.name || "Контакт заявителя"}</p>
              {phone ? (
                <Button asChild variant="outline" size="lg" className="mt-3 w-full text-base">
                  <a href={`tel:${phone}`}>
                    <Phone className="size-5" aria-hidden />
                    Позвонить
                    <span className="font-normal tabular-nums">{formatPhoneRu(task.contact.phone)}</span>
                  </a>
                </Button>
              ) : (
                <p className="mt-1 text-base text-muted-foreground">Телефон не указан</p>
              )}
            </>
          ) : (
            <p className="mt-2 text-base text-muted-foreground">Контакт не указан</p>
          )}
        </Block>

        <Block id="desc" title="Описание">
          <p className="mt-1.5 whitespace-pre-line break-words text-base">{task.description || "Без описания"}</p>
        </Block>

        {task.attachments.length > 0 && (
          <Block id="files" title="Вложения заявителя" icon={Paperclip}>
            {task.attachments.some((file) => file.kind === "image") && (
              <ul className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">
                {task.attachments
                  .filter((file) => file.kind === "image")
                  .map((file) => (
                    <li key={file.id} className="aspect-square overflow-hidden rounded-lg bg-muted">
                      <a href={file.url} target="_blank" rel="noreferrer" className="block h-full w-full">
                        {/* Вложение отдаёт закрытый маршрут заявки: next/image здесь не нужен. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={file.url} alt={file.fileName} loading="lazy" className="h-full w-full object-cover" />
                      </a>
                    </li>
                  ))}
              </ul>
            )}
            <ul className="mt-2 flex flex-col gap-2">
              {task.attachments
                .filter((file) => file.kind === "document")
                .map((file) => (
                  <li key={file.id}>
                    <a href={file.url} className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-background px-3 text-base">
                      <Paperclip className="size-4 flex-none text-muted-foreground" aria-hidden />
                      <span className="min-w-0 truncate">{file.fileName}</span>
                    </a>
                  </li>
                ))}
            </ul>
          </Block>
        )}

        <PhotoReport
          taskId={task.id}
          phase={photoPhase}
          required={{ before: Boolean(task.photoRule?.photosBeforeRequired), after: Boolean(task.photoRule?.photosAfterRequired) }}
          photos={{ before: task.photos.before.map(mine), after: task.photos.after.map(mine) }}
          freshAfter={freshAfter}
        />

        {task.status === "DONE" && task.result && (
          <Block id="result" title="Результат" testId="task-result">
            <p className="mt-1 text-base text-muted-foreground">Выполнено {formatDateTime(task.result.completedAt)}</p>
            {task.result.text && <p className="mt-1.5 break-words text-base">{task.result.text}</p>}
            {task.result.acceptance && task.result.acceptance !== "ACCEPTED" && (
              <p className="mt-1.5 text-base text-muted-foreground">Результат передан руководителю подразделения.</p>
            )}
            {task.result.comment && <p className="mt-1.5 whitespace-pre-line break-words text-base">Комментарий: {task.result.comment}</p>}
            {task.result.signatureUrl && (
              // Подпись хранится картинкой на белом фоне: показываем как есть при любой теме.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={task.result.signatureUrl} alt="Подпись принимающего" className="mt-2 h-24 w-auto rounded-lg border border-border bg-[#fffefa]" />
            )}
          </Block>
        )}

        <TaskActions
          taskId={task.id}
          actions={actions}
          photoRule={task.photoRule}
          photoCounts={{ before: task.photos.before.length, after: task.photos.after.length, freshAfter }}
          completionHint={completionHint || undefined}
        >
          <Block id="history" title="История" icon={History}>
            <ol data-testid="task-history" className="mt-4 flex flex-col">
              {task.history.map((item, index) => {
                const last = index === task.history.length - 1
                const current = index === currentStep
                return (
                  <li
                    key={item.id}
                    data-kind={item.kind}
                    data-action={item.action}
                    aria-current={current ? "step" : undefined}
                    className="relative min-w-0 pb-4 pl-8 last:pb-0"
                  >
                    {!last && <span aria-hidden className="absolute -bottom-1.5 left-[7.5px] top-6 w-px bg-border" />}
                    <span
                      aria-hidden
                      className={cn(
                        "absolute left-0 top-1.5 size-4 rounded-full border-2",
                        current ? "border-primary bg-primary ring-4 ring-primary/15" : item.kind === "view" ? "border-border bg-card" : "border-primary/60 bg-card",
                      )}
                    />
                    <p className={cn("break-words text-base", item.kind === "view" ? "text-muted-foreground" : current ? "font-semibold" : "font-medium")}>{item.title}</p>
                    {item.detail && <p className="whitespace-pre-line break-words text-base">{item.detail}</p>}
                    <p className="text-sm text-muted-foreground">
                      {item.actor ? `${item.actor} · ` : ""}
                      <time dateTime={item.at.toISOString()} className="tabular-nums">
                        {formatDateTime(item.at)}
                      </time>
                    </p>
                  </li>
                )
              })}
            </ol>
          </Block>
        </TaskActions>
      </main>
    </>
  )
}

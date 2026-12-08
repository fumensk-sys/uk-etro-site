"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Camera, Loader2, Lock, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import {
  ACTION_LABELS,
  completionBlockedMessage,
  missingForCompletion,
  OTHER_REASON,
  PAUSE_REASONS,
  type EmployeeAction,
  type PhotoRule,
} from "@/lib/employee/actions"
import { readErrorResponse } from "@/lib/employee/client-errors"
import {
  ACTION_COOLDOWN_MS,
  hasNonEmptyDraft,
  parseTaskDraft,
  taskDraftStorageKey,
} from "@/lib/employee/pwa-guards"
import { cn } from "@/lib/utils"
import { HoldActionButton } from "./hold-action-button"
import { PHOTO_REPORT_ID } from "./task-parts"
import { SignaturePad, type SignaturePadHandle } from "./signature-pad"
import { usePendingUploads } from "./upload-store"
import { useKeyboardFlag } from "./use-keyboard-flag"
import { useOnline } from "./use-online"

type Acceptance = "ACCEPTED" | "ABSENT" | "REFUSED"

type FormState = {
  reason: string
  comment: string
  acceptance: Acceptance
  firstName: string
  lastName: string
  acceptedAt: string
  acceptanceReason: string
}

const emptyForm: FormState = {
  reason: "",
  comment: "",
  acceptance: "ACCEPTED",
  firstName: "",
  lastName: "",
  acceptedAt: "",
  acceptanceReason: "",
}

// Текст из missingForCompletion: загрузку фото не добавить заново, поэтому кнопка «Добавить фото» не нужна.
const UPLOADING_BLOCKER = "дождаться загрузки фото"

// Действия с формой открывают нижнюю панель, остальные отправляются сразу.
const WITH_FORM: EmployeeAction[] = ["pause", "submit_for_approval", "complete"]

function newKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function localNow() {
  const now = new Date()
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset())
  return now.toISOString().slice(0, 16)
}

/** Имя и фамилия принимающего: так же уходят в acceptedByName завершения и в signerName подписи. */
function acceptorName(form: FormState) {
  return `${form.firstName.trim()} ${form.lastName.trim()}`
}

function payloadFor(action: EmployeeAction, form: FormState, signatureId?: string): Record<string, unknown> {
  if (action === "pause") return { reason: form.reason, comment: form.comment.trim() || undefined }
  if (action === "submit_for_approval") return { comment: form.comment.trim() }
  if (action === "complete") {
    if (form.acceptance === "ACCEPTED") {
      return {
        acceptance: "ACCEPTED",
        acceptedByName: acceptorName(form),
        acceptedAt: form.acceptedAt ? new Date(form.acceptedAt).toISOString() : undefined,
        signatureId,
        comment: form.comment.trim() || undefined,
      }
    }
    return { acceptance: form.acceptance, acceptanceReason: form.acceptanceReason.trim(), comment: form.comment.trim() || undefined }
  }
  return {}
}

function missingFields(action: EmployeeAction, form: FormState): string[] {
  const out: string[] = []
  if (action === "pause") {
    if (!form.reason) out.push("причина")
    else if (form.reason === OTHER_REASON && form.comment.trim().length < 5) out.push("комментарий")
  }
  if (action === "submit_for_approval" && form.comment.trim().length < 5) out.push("описание дополнительных работ")
  if (action === "complete") {
    if (form.acceptance === "ACCEPTED") {
      if (!form.firstName.trim()) out.push("имя принимающего")
      if (!form.lastName.trim()) out.push("фамилия принимающего")
      if (!form.acceptedAt) out.push("дата и время")
    } else if (form.acceptanceReason.trim().length < 5) out.push("причина")
  }
  return out
}

function writeDraft(taskId: string, action: EmployeeAction, form: FormState) {
  if (typeof window === "undefined") return
  const key = taskDraftStorageKey(taskId, action)
  try {
    if (!hasNonEmptyDraft(form)) {
      window.localStorage.removeItem(key)
      return
    }
    window.localStorage.setItem(
      key,
      JSON.stringify({
        reason: form.reason,
        comment: form.comment,
        acceptance: form.acceptance,
        firstName: form.firstName,
        lastName: form.lastName,
        acceptanceReason: form.acceptanceReason,
        savedAt: new Date().toISOString(),
      }),
    )
  } catch {
    // Приватный режим или переполнение квоты — продолжаем без прерывания работы.
  }
}

function readDraft(taskId: string, action: EmployeeAction) {
  if (typeof window === "undefined") return null
  try {
    return parseTaskDraft(window.localStorage.getItem(taskDraftStorageKey(taskId, action)))
  } catch {
    return null
  }
}

function clearDraft(taskId: string, action: EmployeeAction) {
  if (typeof window === "undefined") return
  try {
    window.localStorage.removeItem(taskDraftStorageKey(taskId, action))
  } catch {
    // ignore
  }
}

type Props = {
  taskId: string
  actions: EmployeeAction[]
  completionHint?: string
  photoRule?: PhotoRule | null
  /** freshAfter — новые фото «после» с начала доработки; null — задание не на доработке. */
  photoCounts?: { before: number; after: number; freshAfter?: number | null }
  /** Выводится между блоком «Другие действия» и закреплённой панелью (история задания). */
  children?: React.ReactNode
}

export function TaskActions({ taskId, actions, completionHint, photoRule = null, photoCounts = { before: 0, after: 0 }, children }: Props) {
  const router = useRouter()
  const online = useOnline()
  const keyboardOpen = useKeyboardFlag()
  const uploading = usePendingUploads(taskId)
  const [open, setOpen] = useState<EmployeeAction | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [draftRestored, setDraftRestored] = useState(false)
  const [busy, setBusy] = useState<EmployeeAction | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Защита от случайного двойного нажатия: 450 мс блокировка основной кнопки после смены статуса.
  const [cooldownActive, setCooldownActive] = useState(false)
  const actionsKey = actions.join(",")
  const prevActionsKeyRef = useRef(actionsKey)
  const cooldownTimerRef = useRef<number | null>(null)
  const formRef = useRef(form)
  const openRef = useRef(open)

  // Один ключ на намерение: повтор после сбоя связи отправляет тот же ключ и не создаёт дубликат.
  const [pending, setPending] = useState<{ action: EmployeeAction; key: string } | null>(null)
  // Подпись: есть ли штрих и загруженная запись. Ключ загрузки меняется с каждым штрихом и при очистке,
  // поэтому повтор после сбоя связи отправляет ровно то, что на холсте.
  const pad = useRef<SignaturePadHandle>(null)
  const [signed, setSigned] = useState(false)
  const [signature, setSignature] = useState<{ key: string; photoId?: string }>(() => ({ key: newKey() }))
  // Имя принимающего поменяли после подписи: подпись стёрта, нужна новая (ТЗ 3.2.5).
  const [resign, setResign] = useState(false)

  useEffect(() => {
    formRef.current = form
    openRef.current = open
    if (open) writeDraft(taskId, open, form)
  }, [form, open, taskId])

  // Сохранение черновика комментария/причины в localStorage на pagehide и visibilitychange.
  useEffect(() => {
    const flush = () => {
      if (openRef.current) writeDraft(taskId, openRef.current, formRef.current)
    }
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush()
    }
    window.addEventListener("pagehide", flush)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      window.removeEventListener("pagehide", flush)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [taskId])

  const triggerCooldown = useCallback(() => {
    if (cooldownTimerRef.current !== null) window.clearTimeout(cooldownTimerRef.current)
    setCooldownActive(true)
    cooldownTimerRef.current = window.setTimeout(() => {
      cooldownTimerRef.current = null
      setCooldownActive(false)
    }, ACTION_COOLDOWN_MS)
  }, [])

  // При смене доступных действий (после смены статуса задания) включаем 450 мс защиту от двойного нажатия.
  useEffect(() => {
    if (prevActionsKeyRef.current === actionsKey) return
    prevActionsKeyRef.current = actionsKey
    const startTimer = window.setTimeout(triggerCooldown, 0)
    return () => window.clearTimeout(startTimer)
  }, [actionsKey, triggerCooldown])

  useEffect(
    () => () => {
      if (cooldownTimerRef.current !== null) window.clearTimeout(cooldownTimerRef.current)
    },
    [],
  )

  if (actions.length === 0) return <>{children}</>

  async function uploadSignature(): Promise<string | null> {
    if (signature.photoId) return signature.photoId
    const blob = await pad.current?.toBlob()
    if (!blob) return null
    const body = new FormData()
    body.set("stage", "signature")
    body.set("idempotencyKey", signature.key)
    body.set("signerName", acceptorName(form))
    body.set("file", blob, "signature.png")
    const response = await fetch(`/api/employee/tasks/${encodeURIComponent(taskId)}/photos`, { method: "POST", body })
    if (!response.ok) throw new Error(await readErrorResponse(response, "Не удалось загрузить подпись."))
    const data = (await response.json()) as { photo: { id: string } }
    setSignature({ key: signature.key, photoId: data.photo.id })
    return data.photo.id
  }

  async function submit(action: EmployeeAction) {
    const attempt = pending && pending.action === action ? pending : { action, key: newKey() }
    setPending(attempt)
    setBusy(action)
    setError(null)
    try {
      let signatureId: string | undefined
      if (action === "complete" && form.acceptance === "ACCEPTED") {
        try {
          signatureId = (await uploadSignature()) ?? undefined
        } catch (failure) {
          setError(failure instanceof Error && failure.message ? `Подпись не сохранилась: ${failure.message}` : "Подпись не сохранилась.")
          return
        }
      }
      const response = await fetch(`/api/employee/tasks/${encodeURIComponent(taskId)}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, idempotencyKey: attempt.key, payload: payloadFor(action, form, signatureId) }),
      })
      if (!response.ok) {
        setError(await readErrorResponse(response, "Не удалось выполнить действие."))
        // Статус могли изменить на сервере (согласование, другой руководитель): кнопки — по свежим данным.
        if (response.status === 409) router.refresh()
        return
      }
      clearDraft(taskId, action)
      setPending(null)
      setOpen(null)
      setForm(emptyForm)
      setDraftRestored(false)
      setSigned(false)
      setSignature({ key: newKey() })
      triggerCooldown()
      router.refresh()
    } catch {
      setError("Нет связи. Проверьте интернет и повторите — действие не задвоится.")
    } finally {
      setBusy(null)
    }
  }

  function start(action: EmployeeAction) {
    setError(null)
    if (WITH_FORM.includes(action)) {
      const savedDraft = readDraft(taskId, action)
      setForm({
        ...emptyForm,
        acceptedAt: action === "complete" ? localNow() : "",
        ...(savedDraft
          ? {
              reason: savedDraft.reason ?? "",
              comment: savedDraft.comment ?? "",
              acceptance: savedDraft.acceptance ?? "ACCEPTED",
              firstName: savedDraft.firstName ?? "",
              lastName: savedDraft.lastName ?? "",
              acceptanceReason: savedDraft.acceptanceReason ?? "",
            }
          : {}),
      })
      setDraftRestored(Boolean(savedDraft))
      setSigned(false)
      setSignature({ key: newKey() })
      setResign(false)
      setOpen(action)
      return
    }
    void submit(action)
  }

  const [primary, ...secondary] = actions
  const missing = open ? missingFields(open, form) : []
  // «Завершить» становится главной, когда есть всё нужное; пока не хватает фото — главная «Добавить фото»,
  // причина — одной строкой над кнопкой (подпись проверяется уже в форме).
  const barBlockers = primary === "complete" ? missingForCompletion(photoRule, { ...photoCounts, uploading }) : []
  const photosMissing = barBlockers.some((item) => item !== UPLOADING_BLOCKER)
  const missingPhotosCount =
    (photoRule?.photosBeforeRequired && photoCounts.before === 0 ? 1 : 0) +
    (typeof photoCounts.freshAfter === "number"
      ? photoCounts.freshAfter === 0
        ? 1
        : 0
      : photoRule?.photosAfterRequired && photoCounts.after === 0
        ? 1
        : 0)
  // Фото и подпись не блокируют кнопку, а объясняют, чего не хватает (ТЗ 3.2.4, 3.2.5).
  const blockers =
    open === "complete"
      ? missingForCompletion(photoRule, { ...photoCounts, uploading }, { signature: form.acceptance === "ACCEPTED" && !signed })
      : []
  const field = (key: keyof FormState) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [key]: event.target.value })
  // Подпись принадлежит тому, чьё имя стояло, когда расписывались: другое имя — подпись заново.
  const nameField = (key: "firstName" | "lastName") => (event: React.ChangeEvent<HTMLInputElement>) => {
    setForm({ ...form, [key]: event.target.value })
    if (signed) {
      pad.current?.clear()
      setResign(true)
    }
  }
  const namesReady = Boolean(form.firstName.trim() && form.lastName.trim())
  // Холст подписи есть только у варианта «принял»: после смены варианта он снова пустой, поэтому и прежняя
  // подпись в форме больше не считается (ревью чата 7, п. 2а).
  const changeAcceptance = (acceptance: Acceptance) => {
    setForm({ ...form, acceptance })
    setSigned(false)
    setSignature({ key: newKey() })
    setResign(false)
  }

  const primaryDisabled = busy !== null || !online || barBlockers.length > 0 || cooldownActive
  const submitDisabled = missing.length > 0 || busy !== null || !online

  return (
    <>
      {secondary.length > 0 && (
        <section aria-labelledby="other-actions" data-testid="task-other-actions" className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <h2 id="other-actions" className="text-lg font-semibold">
            Другие действия
          </h2>
          <div className="mt-3 flex flex-col gap-2">
            {secondary.map((action) => (
              <Button
                key={action}
                type="button"
                data-testid={`task-action-${action}`}
                variant="outline"
                className="h-auto min-h-11 w-full justify-start whitespace-normal px-4 py-2 text-left text-base leading-tight"
                disabled={busy !== null || !online}
                onClick={() => start(action)}
              >
                {busy === action && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                {ACTION_LABELS[action]}
              </Button>
            ))}
          </div>
        </section>
      )}

      {children}

      {/* Вплотную к нижнему меню (min-h-14 и граница); скрывается при открытой экранной клавиатуре. */}
      <div
        data-testid="task-actions"
        className={cn(
          "sticky bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))] z-20 -mx-4 border-t border-border bg-background/95 px-4 py-3 backdrop-blur-md",
          keyboardOpen && "hidden",
        )}
      >
        {!online && <p className="mb-2 text-sm text-muted-foreground">Нет связи: действия станут доступны, когда сеть вернётся.</p>}
        {error && !open && (
          <p role="alert" className="mb-2 text-sm text-destructive">
            {error}
          </p>
        )}
        {barBlockers.length > 0 && (
          <p id="complete-blockers" data-testid="task-complete-blockers" className="mb-2 flex items-start gap-2 text-sm font-medium">
            <Lock className="mt-0.5 size-4 flex-none text-muted-foreground" aria-hidden />
            <span>
              {completionBlockedMessage(barBlockers)}
              {missingPhotosCount > 0 ? ` (нужно ещё ${missingPhotosCount} фото)` : ""}
            </span>
          </p>
        )}
        {photosMissing ? (
          <Button asChild size="lg" className="h-14 w-full text-base">
            <a href={`#${PHOTO_REPORT_ID}`} data-testid="task-action-add-photo" aria-describedby="complete-blockers">
              <Camera className="size-5" aria-hidden />
              Добавить фото
            </a>
          </Button>
        ) : primary === "complete" ? (
          <HoldActionButton
            data-testid={`task-action-${primary}`}
            className="h-14 w-full text-base"
            disabled={primaryDisabled}
            aria-describedby={barBlockers.length > 0 ? "complete-blockers" : undefined}
            onConfirm={() => start(primary)}
          >
            {busy === primary && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {barBlockers.includes(UPLOADING_BLOCKER)
              ? "Дождитесь загрузки фото…"
              : error && !open && pending?.action === primary
                ? "Повторить"
                : ACTION_LABELS[primary]}
          </HoldActionButton>
        ) : (
          <Button
            type="button"
            data-testid={`task-action-${primary}`}
            data-cooldown={cooldownActive ? "true" : undefined}
            className="h-14 w-full text-base"
            disabled={primaryDisabled}
            aria-describedby={barBlockers.length > 0 ? "complete-blockers" : undefined}
            onClick={() => start(primary)}
          >
            {busy === primary && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {error && !open && pending?.action === primary ? "Повторить" : ACTION_LABELS[primary]}
          </Button>
        )}
      </div>

      <Sheet open={open !== null} onOpenChange={(value) => !value && busy === null && setOpen(null)}>
        <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto rounded-t-2xl">
          {open && (
            <form
              className="flex flex-col gap-4 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
              onSubmit={(event) => {
                event.preventDefault()
                if (missing.length > 0) return
                if (blockers.length > 0) {
                  setError(completionBlockedMessage(blockers))
                  return
                }
                void submit(open)
              }}
            >
              <SheetHeader className="px-0">
                <SheetTitle>{ACTION_LABELS[open]}</SheetTitle>
                <SheetDescription>
                  {open === "pause" && "Задание перейдёт в статус «Приостановлена». Причина сохранится в истории и будет видна руководителю."}
                  {open === "submit_for_approval" &&
                    "Платные работы уходят в договорной отдел и до решения не выполняются. После решения задание вернётся к вам."}
                  {open === "complete" && "Укажите, кто принял работу. Если принимающего нет или он отказался, результат уйдёт ответственному сотруднику УК."}
                </SheetDescription>
              </SheetHeader>

              {draftRestored && (
                <div
                  data-testid="task-draft-restored"
                  role="status"
                  className="flex items-center justify-between gap-2 rounded-xl border border-info/30 bg-info/10 px-3 py-2 text-sm text-info"
                >
                  <span>Восстановлен сохранённый черновик.</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-9 gap-1 px-2 text-info hover:text-info"
                    onClick={() => {
                      clearDraft(taskId, open)
                      setForm({ ...emptyForm, acceptedAt: open === "complete" ? localNow() : "" })
                      setDraftRestored(false)
                    }}
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    Очистить
                  </Button>
                </div>
              )}

              {open === "pause" && (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">Причина</legend>
                  {PAUSE_REASONS.map((reason) => (
                    <label
                      key={reason}
                      className={cn(
                        "flex min-h-12 items-center gap-3 rounded-xl border px-3 text-sm",
                        form.reason === reason ? "border-primary bg-accent" : "border-border",
                      )}
                    >
                      <input type="radio" name="pause-reason" value={reason} checked={form.reason === reason} onChange={() => setForm({ ...form, reason })} />
                      {reason}
                    </label>
                  ))}
                </fieldset>
              )}

              {open === "complete" && (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">Приёмка</legend>
                  {(
                    [
                      ["ACCEPTED", "Работу принял представитель на объекте"],
                      ["ABSENT", "Принимающего нет на месте"],
                      ["REFUSED", "Принимающий отказался принять"],
                    ] as const
                  ).map(([value, label]) => (
                    <label
                      key={value}
                      className={cn(
                        "flex min-h-12 items-center gap-3 rounded-xl border px-3 text-sm",
                        form.acceptance === value ? "border-primary bg-accent" : "border-border",
                      )}
                    >
                      <input type="radio" name="acceptance" value={value} checked={form.acceptance === value} onChange={() => changeAcceptance(value)} />
                      {label}
                    </label>
                  ))}
                </fieldset>
              )}

              {open === "complete" && form.acceptance === "ACCEPTED" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="acceptor-first">Имя принимающего</Label>
                    <Input id="acceptor-first" autoComplete="off" value={form.firstName} onChange={nameField("firstName")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="acceptor-last">Фамилия</Label>
                    <Input id="acceptor-last" autoComplete="off" value={form.lastName} onChange={nameField("lastName")} />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="accepted-at">Дата и время приёмки</Label>
                    <Input id="accepted-at" type="datetime-local" value={form.acceptedAt} onChange={field("acceptedAt")} />
                  </div>
                  <div className="sm:col-span-2">
                    <SignaturePad
                      ref={pad}
                      label="Подпись принимающего"
                      disabled={!namesReady}
                      hint={
                        !namesReady
                          ? "Сначала укажите имя и фамилию принимающего, затем принимающий расписывается пальцем на экране."
                          : resign
                            ? "Имя принимающего изменилось — попросите расписаться заново."
                            : undefined
                      }
                      onChange={(value) => {
                        setSigned(value)
                        // Новый штрих или очистка — новая загрузка.
                        setSignature({ key: newKey() })
                        setError(null)
                        if (value) setResign(false)
                      }}
                    />
                  </div>
                </div>
              )}

              {open === "complete" && form.acceptance !== "ACCEPTED" && (
                <div className="space-y-1.5">
                  <Label htmlFor="acceptance-reason">Причина</Label>
                  <Textarea id="acceptance-reason" rows={3} value={form.acceptanceReason} onChange={field("acceptanceReason")} />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="action-comment">
                  {open === "submit_for_approval" ? "Какие работы нужны и почему они платные" : "Комментарий"}
                  {open !== "submit_for_approval" && !(open === "pause" && form.reason === OTHER_REASON) && (
                    <span className="font-normal text-muted-foreground"> (необязательно)</span>
                  )}
                </Label>
                <Textarea id="action-comment" rows={3} value={form.comment} onChange={field("comment")} />
              </div>

              {open === "complete" && completionHint && <p className="text-sm text-muted-foreground">{completionHint}</p>}
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              {missing.length > 0 && <p className="text-sm text-muted-foreground">Осталось: {missing.join(", ")}.</p>}
              {!online && <p className="text-sm text-destructive">Нет связи. Введённые данные сохранятся в черновике, отправьте их, когда сеть вернётся.</p>}

              {open === "complete" && form.acceptance === "REFUSED" ? (
                <HoldActionButton
                  data-testid="task-action-submit"
                  strictHold
                  variant="destructive"
                  className="h-14 w-full text-base"
                  disabled={submitDisabled}
                  confirmDialogTitle="Подтвердить отказ от приёмки?"
                  confirmDialogDescription="Задание завершится с отметкой «Принимающий отказался принять», уведомление уйдёт руководителю подразделения."
                  confirmDialogLabel="Подтвердить отказ"
                  holdHint="Удерживайте кнопку 0,6 с, чтобы оформить отказ от приёмки"
                  onConfirm={() => {
                    if (missing.length > 0) return
                    if (blockers.length > 0) {
                      setError(completionBlockedMessage(blockers))
                      return
                    }
                    void submit("complete")
                  }}
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  {busy ? "Отправляется…" : "Удерживайте — оформить отказ"}
                </HoldActionButton>
              ) : (
                <Button type="submit" data-testid="task-action-submit" className="h-14 text-base" disabled={submitDisabled}>
                  {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  {busy ? "Отправляется…" : error ? "Повторить отправку" : ACTION_LABELS[open]}
                </Button>
              )}
            </form>
          )}
        </SheetContent>
      </Sheet>
    </>
  )
}

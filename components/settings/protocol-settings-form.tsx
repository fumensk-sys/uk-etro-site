"use client"

/**
 * Протокол настройки (ТЗ 1.3, handoff 2.1): только ADMIN. Три группы параметров, каждая — свой ключ
 * `/api/admin/settings/<key>`; сохраняются только изменённые группы. Сброса значений по умолчанию в API
 * нет: кнопка «Подставить значения по умолчанию» заполняет форму, сохранение — отдельным шагом.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, useWatch, type FieldPath } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import {
  CalendarClock,
  CalendarOff,
  Check,
  ChevronDown,
  CircleAlert,
  Mail,
  Plus,
  RotateCcw,
  RotateCw,
  Save,
  Settings2,
  TriangleAlert,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { StatusBadge } from "@/components/ui/status-badge"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Collapsible, Reveal, StaggerList } from "@/components/ui/motion"
import { MailDomainAutolinkManager } from "@/components/mail/domain-autolink-manager"
import { MailboxTagsEditor } from "@/components/settings/mailbox-tags-editor"
import {
  DEFAULT_MAILBOX_TAGS,
  MAILBOX_TAG_ICONS,
  MAILBOX_TAG_TONES,
  type MailboxTagConfig,
} from "@/lib/mail/service-mailboxes"
import { cn } from "@/lib/utils"

const DEADLINES_KEY = "notifications.deadlines"
const RECURRENCE_KEY = "requests.recurrence"
const BILLING_KEY = "billing.rules"
const MAILBOXES_KEY = "mail.mailbox_tags"

const MAX_MINUTES = 7 * 24 * 60
const TIME = /^\d{2}:\d{2}$/

const MONTH_END_RULES = ["CLAMP_TO_MONTH_END", "NEXT_MONTH_FIRST_DAY"] as const
const BUSINESS_DAY_SHIFTS = ["NONE", "NEXT_BUSINESS_DAY", "PREVIOUS_BUSINESS_DAY"] as const
const TARIFF_SPLITS = ["BOUNDARY_ONLY", "PROPORTIONAL_DAYS"] as const
const MISSING_PERIODS = ["CARRY_OVER", "REQUIRE_PREVIOUS"] as const
const PRICE_BASES = ["GROSS", "NET"] as const

function minutesOf(value: string) {
  const [hours, minutes] = value.split(":").map(Number)
  return hours * 60 + minutes
}

function whole(label: string, min: number, max: number, unit: string) {
  return z
    .number({ invalid_type_error: "Введите число" })
    .int("Нужно целое число")
    .min(min, `${label}: не меньше ${min} ${unit}`)
    .max(max, `${label}: не больше ${max} ${unit}`)
}

const formSchema = z.object({
  deadlines: z
    .object({
      workStart: z.string().regex(TIME, "Укажите время начала"),
      workEnd: z.string().regex(TIME, "Укажите время окончания"),
      workDays: z.array(z.number().int().min(1).max(7)).min(1, "Выберите хотя бы один рабочий день"),
      unacceptedMinutes: whole("Порог эскалации", 5, MAX_MINUTES, "мин"),
      reminderLeadMinutes: whole("Напоминание", 5, MAX_MINUTES, "мин"),
      overdueRepeatHours: whole("Повтор", 0, 24 * 30, "ч"),
      overdueLookbackHours: whole("Окно учёта", 1, 24 * 90, "ч"),
      timeZone: z.string().min(1, "Выберите часовой пояс").max(64),
    })
    .superRefine((value, ctx) => {
      if (TIME.test(value.workStart) && TIME.test(value.workEnd) && minutesOf(value.workStart) >= minutesOf(value.workEnd)) {
        ctx.addIssue({ code: "custom", path: ["workEnd"], message: "Окончание должно быть позже начала" })
      }
    }),
  recurrence: z.object({
    monthEndRule: z.enum(MONTH_END_RULES),
    businessDayShift: z.enum(BUSINESS_DAY_SHIFTS),
    workDays: z.array(z.number().int().min(1).max(7)).min(1, "Выберите хотя бы один рабочий день"),
    timeZone: z.string().min(1, "Выберите часовой пояс").max(64),
    holidays: z
      .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Дата в формате ГГГГ-ММ-ДД"))
      .max(400, "Не больше 400 дат"),
  }),
  billing: z.object({
    tariffSplit: z.enum(TARIFF_SPLITS),
    missingPeriod: z.enum(MISSING_PERIODS),
    priceBasis: z.enum(PRICE_BASES),
  }),
  mailboxes: z.object({
    tags: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(40),
          label: z.string().trim().min(1, "Укажите название каждого тега.").max(40),
          fullLabel: z.string().trim().max(80),
          tone: z.enum(MAILBOX_TAG_TONES),
          icon: z.enum(MAILBOX_TAG_ICONS),
          aliases: z.array(z.string().trim().email("Некорректный адрес электронной почты в списке.")).min(1, "У каждого тега должен быть хотя бы один адрес электронной почты."),
        }),
      )
      .min(1, "Должен остаться хотя бы один тег ящика."),
  }),
})

type FormValues = z.infer<typeof formSchema>
type GroupName = keyof FormValues
type FieldName = FieldPath<FormValues>

const DEFAULTS: FormValues = {
  deadlines: {
    workStart: "08:00",
    workEnd: "17:00",
    workDays: [1, 2, 3, 4, 5],
    unacceptedMinutes: 120,
    reminderLeadMinutes: 120,
    overdueRepeatHours: 0,
    overdueLookbackHours: 24,
    timeZone: "Asia/Novosibirsk",
  },
  recurrence: {
    monthEndRule: "CLAMP_TO_MONTH_END",
    businessDayShift: "NONE",
    workDays: [1, 2, 3, 4, 5],
    timeZone: "Asia/Novosibirsk",
    holidays: [],
  },
  billing: { tariffSplit: "BOUNDARY_ONLY", missingPeriod: "CARRY_OVER", priceBasis: "GROSS" },
  mailboxes: {
    tags: DEFAULT_MAILBOX_TAGS.map((tag) => ({ ...tag, aliases: [...tag.aliases] })),
  },
}

const GROUP_KEYS: Record<GroupName, string> = {
  deadlines: DEADLINES_KEY,
  recurrence: RECURRENCE_KEY,
  billing: BILLING_KEY,
  mailboxes: MAILBOXES_KEY,
}
const GROUP_TITLES: Record<GroupName, string> = {
  deadlines: "Контроль сроков и уведомления",
  recurrence: "Плановые задачи",
  billing: "Начисления по приборам учёта",
  mailboxes: "Теги почтовых ящиков и алиасы",
}

const WEEK_DAYS = [
  { value: 1, short: "Пн", full: "понедельник" },
  { value: 2, short: "Вт", full: "вторник" },
  { value: 3, short: "Ср", full: "среда" },
  { value: 4, short: "Чт", full: "четверг" },
  { value: 5, short: "Пт", full: "пятница" },
  { value: 6, short: "Сб", full: "суббота" },
  { value: 7, short: "Вс", full: "воскресенье" },
]

const TIME_ZONES = [
  { value: "Europe/Kaliningrad", label: "Калининград (UTC+2)" },
  { value: "Europe/Moscow", label: "Москва (UTC+3)" },
  { value: "Europe/Samara", label: "Самара (UTC+4)" },
  { value: "Asia/Yekaterinburg", label: "Екатеринбург (UTC+5)" },
  { value: "Asia/Omsk", label: "Омск (UTC+6)" },
  { value: "Asia/Novosibirsk", label: "Новосибирск (UTC+7)" },
  { value: "Asia/Krasnoyarsk", label: "Красноярск (UTC+7)" },
  { value: "Asia/Irkutsk", label: "Иркутск (UTC+8)" },
  { value: "Asia/Yakutsk", label: "Якутск (UTC+9)" },
  { value: "Asia/Vladivostok", label: "Владивосток (UTC+10)" },
  { value: "Asia/Magadan", label: "Магадан (UTC+11)" },
  { value: "Asia/Kamchatka", label: "Камчатка (UTC+12)" },
]

type SettingItem = { key: string; title: string; value: Record<string, unknown> }

function splitWorkHours(value: unknown): { workStart: string; workEnd: string } {
  const match = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(typeof value === "string" ? value.trim() : "")
  if (!match) return { workStart: DEFAULTS.deadlines.workStart, workEnd: DEFAULTS.deadlines.workEnd }
  const pad = (hours: string, minutes: string) => `${hours.padStart(2, "0")}:${minutes}`
  return { workStart: pad(match[1], match[2]), workEnd: pad(match[3], match[4]) }
}

function pick<T extends readonly string[]>(options: T, value: unknown, fallback: T[number]): T[number] {
  return typeof value === "string" && (options as readonly string[]).includes(value) ? (value as T[number]) : fallback
}

function numberOr(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

function parseMailboxTagsForForm(raw: unknown): MailboxTagConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULTS.mailboxes.tags.map((tag) => ({ ...tag, aliases: [...tag.aliases] }))
  }
  const parsed: MailboxTagConfig[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue
    const obj = entry as Record<string, unknown>
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim().toLowerCase() : ""
    const label = typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : ""
    const fullLabel = typeof obj.fullLabel === "string" && obj.fullLabel.trim() ? obj.fullLabel.trim() : label
    const tone = pick(MAILBOX_TAG_TONES, obj.tone, "info")
    const icon = pick(MAILBOX_TAG_ICONS, obj.icon, "mail")
    const aliases = Array.isArray(obj.aliases)
      ? [...new Set(obj.aliases.filter((item): item is string => typeof item === "string" && item.includes("@")).map((item) => item.trim().toLowerCase()))]
      : []
    if (id && label && aliases.length > 0) {
      parsed.push({ id, label, fullLabel, tone, icon, aliases })
    }
  }
  return parsed.length > 0 ? parsed : DEFAULTS.mailboxes.tags.map((tag) => ({ ...tag, aliases: [...tag.aliases] }))
}

function toFormValues(items: SettingItem[]): FormValues {
  const value = (key: string) => items.find((item) => item.key === key)?.value ?? {}
  const deadlines = value(DEADLINES_KEY)
  const recurrence = value(RECURRENCE_KEY)
  const billing = value(BILLING_KEY)
  const mailboxes = value(MAILBOXES_KEY)
  const d = DEFAULTS.deadlines
  return {
    deadlines: {
      ...splitWorkHours(deadlines.workHours),
      workDays: Array.isArray(deadlines.workDays) ? [...(deadlines.workDays as number[])].sort((a, b) => a - b) : d.workDays,
      unacceptedMinutes: numberOr(deadlines.unacceptedMinutes, d.unacceptedMinutes),
      reminderLeadMinutes: numberOr(deadlines.reminderLeadMinutes, d.reminderLeadMinutes),
      overdueRepeatHours: numberOr(deadlines.overdueRepeatHours, d.overdueRepeatHours),
      overdueLookbackHours: numberOr(deadlines.overdueLookbackHours, d.overdueLookbackHours),
      timeZone: typeof deadlines.timeZone === "string" && deadlines.timeZone ? deadlines.timeZone : d.timeZone,
    },
    recurrence: {
      monthEndRule: pick(MONTH_END_RULES, recurrence.monthEndRule, DEFAULTS.recurrence.monthEndRule),
      businessDayShift: pick(BUSINESS_DAY_SHIFTS, recurrence.businessDayShift, DEFAULTS.recurrence.businessDayShift),
      workDays: Array.isArray(recurrence.workDays) ? [...(recurrence.workDays as number[])].sort((a, b) => a - b) : DEFAULTS.recurrence.workDays,
      timeZone: typeof recurrence.timeZone === "string" && recurrence.timeZone ? recurrence.timeZone : DEFAULTS.recurrence.timeZone,
      holidays: Array.isArray(recurrence.holidays) ? [...(recurrence.holidays as string[])].sort() : [],
    },
    billing: {
      tariffSplit: pick(TARIFF_SPLITS, billing.tariffSplit, DEFAULTS.billing.tariffSplit),
      missingPeriod: pick(MISSING_PERIODS, billing.missingPeriod, DEFAULTS.billing.missingPeriod),
      priceBasis: pick(PRICE_BASES, billing.priceBasis, DEFAULTS.billing.priceBasis),
    },
    mailboxes: {
      tags: parseMailboxTagsForForm(mailboxes.tags),
    },
  }
}

function payloadOf(group: GroupName, values: FormValues) {
  if (group === "deadlines") {
    const { workStart, workEnd, workDays, ...rest } = values.deadlines
    return { ...rest, workHours: `${workStart}-${workEnd}`, workDays: [...workDays].sort((a, b) => a - b) }
  }
  if (group === "recurrence") return { ...values.recurrence, holidays: [...values.recurrence.holidays].sort() }
  if (group === "mailboxes") {
    return {
      tags: values.mailboxes.tags.map((tag) => ({
        id: tag.id.trim().toLowerCase(),
        label: tag.label.trim(),
        fullLabel: tag.fullLabel.trim() || tag.label.trim(),
        tone: tag.tone,
        icon: tag.icon,
        aliases: [...new Set(tag.aliases.map((alias) => alias.trim().toLowerCase()).filter(Boolean))],
      })),
    }
  }
  return { ...values.billing }
}

function sameGroup(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function formatMinutes(value: number) {
  if (!Number.isFinite(value) || value < 0) return ""
  if (value < 60) return `${value} мин`
  const days = Math.floor(value / 1440)
  const hours = Math.floor((value % 1440) / 60)
  const minutes = value % 60
  return [days ? `${days} сут` : "", hours ? `${hours} ч` : "", minutes ? `${minutes} мин` : ""].filter(Boolean).join(" ")
}

function formatHours(value: number) {
  if (!Number.isFinite(value) || value < 0) return ""
  if (value === 0) return "один раз"
  const days = Math.floor(value / 24)
  const hours = value % 24
  return [days ? `${days} сут` : "", hours ? `${hours} ч` : ""].filter(Boolean).join(" ")
}

function formatDate(value: string) {
  const [year, month, day] = value.split("-")
  return `${day}.${month}.${year}`
}

type Issue = { path?: string; field?: string; message?: string }

async function readFailure(response: Response): Promise<{ message: string; issues: Issue[] }> {
  const data = (await response.json().catch(() => ({}))) as { error?: string; code?: string; details?: { issues?: Issue[] } }
  if (response.status === 404) return { message: "Раздел настроек недоступен для вашей учётной записи.", issues: [] }
  if (response.status === 429) return { message: "Слишком много запросов. Подождите минуту и повторите.", issues: [] }
  if (response.status === 403) return { message: "Действие запрещено. Обновите страницу и войдите заново.", issues: [] }
  const issues = response.status === 400 && data.code === "VALIDATION_ERROR" && Array.isArray(data.details?.issues) ? data.details.issues : []
  return { message: typeof data.error === "string" ? data.error : "Не удалось сохранить настройки.", issues }
}

function fieldFor(group: GroupName, issue: Issue): FieldName | null {
  const first = (issue.path ?? issue.field ?? "").split(".")[0]
  if (!first) return null
  if (group === "deadlines") return (first === "workHours" ? "deadlines.workEnd" : `deadlines.${first}`) as FieldName
  return `${group}.${first}` as FieldName
}

/* ---------- Представление ---------- */

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string
  label: string
  hint: string
  error?: string
  children: ReactNode
}) {
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label htmlFor={id} className="text-base font-semibold">
          {label}
        </Label>
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      </div>
      {children}
      {error && (
        <p id={`${id}-error`} role="alert" className="flex items-start gap-1.5 text-sm font-medium text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}
    </div>
  )
}

function GroupFieldset({ legend, hint, error, children }: { legend: string; hint: string; error?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2">
      <legend className="space-y-1">
        <span className="block text-base font-semibold">{legend}</span>
        <span className="block text-sm font-normal text-muted-foreground">{hint}</span>
      </legend>
      {children}
      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}
    </fieldset>
  )
}

type Option<T extends string> = { value: T; title: string; description: string }

function OptionCards<T extends string>({
  name,
  value,
  onChange,
  options,
  labelledBy,
}: {
  name: string
  value: T
  onChange: (value: T) => void
  options: readonly Option<T>[]
  labelledBy?: string
}) {
  return (
    <RadioGroup value={value} onValueChange={(next) => onChange(next as T)} aria-labelledby={labelledBy} className="gap-2">
      {options.map((option) => {
        const id = `${name}-${option.value}`
        return (
          <label
            key={option.value}
            htmlFor={id}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border bg-card p-3 transition-colors hover:bg-accent/60 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/40"
          >
            <RadioGroupItem id={id} value={option.value} className="mt-0.5 size-5" />
            <span className="min-w-0 space-y-0.5">
              <span className="block text-sm font-semibold">{option.title}</span>
              <span className="block text-sm text-muted-foreground">{option.description}</span>
            </span>
          </label>
        )
      })}
    </RadioGroup>
  )
}

const MONTH_END_OPTIONS: readonly Option<(typeof MONTH_END_RULES)[number]>[] = [
  {
    value: "CLAMP_TO_MONTH_END",
    title: "В последний день месяца",
    description: "Если в месяце нет нужного числа, задача выпадает на последний день месяца: 31 января даёт 28 февраля.",
  },
  {
    value: "NEXT_MONTH_FIRST_DAY",
    title: "На 1 число следующего месяца",
    description: "Если в месяце нет нужного числа, задача переносится на первый день следующего месяца: 31 января даёт 1 марта.",
  },
]

const SHIFT_OPTIONS: readonly Option<(typeof BUSINESS_DAY_SHIFTS)[number]>[] = [
  { value: "NONE", title: "Не переносить", description: "Срок остаётся на выпавшей дате, даже если это выходной или праздник." },
  { value: "NEXT_BUSINESS_DAY", title: "На следующий рабочий день", description: "Если дата нерабочая, срок сдвигается вперёд на ближайший рабочий день." },
  { value: "PREVIOUS_BUSINESS_DAY", title: "На предыдущий рабочий день", description: "Если дата нерабочая, срок сдвигается назад на ближайший рабочий день." },
]

const SPLIT_OPTIONS: readonly Option<(typeof TARIFF_SPLITS)[number]>[] = [
  {
    value: "BOUNDARY_ONLY",
    title: "По показанию на дату смены",
    description: "Нужно показание на дату смены тарифа. Пока его нет, строка расчёта помечается «не рассчитано» с причиной.",
  },
  {
    value: "PROPORTIONAL_DAYS",
    title: "Пропорционально дням",
    description: "Без показания на дату смены расход делится по числу дней до и после смены тарифа.",
  },
]

const MISSING_OPTIONS: readonly Option<(typeof MISSING_PERIODS)[number]>[] = [
  {
    value: "CARRY_OVER",
    title: "Перенести в текущий период",
    description: "Расход за пропущенные периоды входит в текущий; пропущенные периоды видны в строке расчёта.",
  },
  {
    value: "REQUIRE_PREVIOUS",
    title: "Требовать показание за прошлый период",
    description: "Строка расчёта не рассчитывается, пока не внесено показание за предыдущий период.",
  },
]

const PRICE_OPTIONS: readonly Option<(typeof PRICE_BASES)[number]>[] = [
  { value: "GROSS", title: "С НДС", description: "Цена с НДС за единицу, округлённая до копеек, как в уведомлении о ценах." },
  { value: "NET", title: "Без НДС", description: "Цена без НДС за единицу; НДС добавляется отдельной строкой." },
]

function SettingsGroup({
  id,
  icon: Icon,
  title,
  description,
  changed,
  hasError,
  children,
  onDefaults,
}: {
  id: string
  icon: LucideIcon
  title: string
  description: string
  changed: boolean
  hasError: boolean
  children: ReactNode
  onDefaults: () => void
}) {
  const [open, setOpen] = useState(true)
  const [seenError, setSeenError] = useState(false)
  if (hasError !== seenError) {
    setSeenError(hasError)
    if (hasError) setOpen(true)
  }
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn(
        "scroll-mt-6 overflow-hidden rounded-xl border bg-card shadow-xs",
        changed ? "border-brass/60" : "border-border",
      )}
    >
      <h2 id={`${id}-title`} className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-panel`}
          onClick={() => setOpen((current) => !current)}
          className="flex min-h-11 w-full items-start gap-3 p-4 text-left outline-none transition-colors hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 sm:p-5"
        >
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-primary">
            <Icon className="size-5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1 space-y-1">
            <span className="flex flex-wrap items-center gap-2 text-lg font-semibold">
              {title}
              {changed && <StatusBadge tone="warning">Не сохранено</StatusBadge>}
            </span>
            <span className="block text-sm font-normal text-muted-foreground">{description}</span>
          </span>
          <ChevronDown className={cn("mt-2 size-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
        </button>
      </h2>
      <Collapsible open={open} id={`${id}-panel`}>
        <div className="space-y-6 border-t p-4 sm:p-5">
          {children}
          <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">Значения подставятся в форму; изменения вступят в силу после сохранения.</p>
            <Button type="button" variant="outline" className="min-h-11" onClick={onDefaults}>
              <RotateCcw aria-hidden="true" />
              Подставить значения по умолчанию
            </Button>
          </div>
        </div>
      </Collapsible>
    </section>
  )
}

/* ---------- Форма ---------- */

function SettingsForm({ initial, mailEnabled = false }: { initial: FormValues; mailEnabled?: boolean }) {
  const [baseline, setBaseline] = useState<FormValues>(initial)
  const [saving, setSaving] = useState(false)
  const [resettingRecurrence, setResettingRecurrence] = useState(false)
  const [formError, setFormError] = useState("")
  const [holidayInput, setHolidayInput] = useState("")
  const [holidayError, setHolidayError] = useState("")
  const form = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: initial, mode: "onChange" })
  const { control, register, setValue, handleSubmit, setError, setFocus, clearErrors, formState } = form

  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, "")
    if (!hash) return
    const target = document.getElementById(hash)
    if (target) {
      target.scrollIntoView({ behavior: "instant" as ScrollBehavior, block: "start" })
    }
  }, [])
  const values = useWatch({ control }) as FormValues
  const errors = formState.errors

  const changed = useMemo(
    () => ({
      deadlines: !sameGroup(payloadOf("deadlines", values), payloadOf("deadlines", baseline)),
      recurrence: !sameGroup(payloadOf("recurrence", values), payloadOf("recurrence", baseline)),
      billing: !sameGroup(payloadOf("billing", values), payloadOf("billing", baseline)),
      mailboxes: !sameGroup(payloadOf("mailboxes", values), payloadOf("mailboxes", baseline)),
    }),
    [values, baseline],
  )
  const changedGroups = (Object.keys(changed) as GroupName[]).filter((group) => changed[group])
  const dirty = changedGroups.length > 0

  useEffect(() => {
    if (!dirty) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!anchor || anchor.target === "_blank" || anchor.origin !== window.location.origin) return
      if (anchor.pathname === window.location.pathname) return
      if (!window.confirm("Есть несохранённые изменения. Уйти со страницы без сохранения?")) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener("beforeunload", beforeUnload)
    document.addEventListener("click", onClick, true)
    return () => {
      window.removeEventListener("beforeunload", beforeUnload)
      document.removeEventListener("click", onClick, true)
    }
  }, [dirty])

  const applyDefaults = useCallback(
    (group: GroupName) => {
      clearErrors()
      setValue(group, DEFAULTS[group] as never, { shouldValidate: true })
      toast.message(`${GROUP_TITLES[group]}: подставлены значения по умолчанию. Нажмите «Сохранить».`)
    },
    [clearErrors, setValue],
  )

  // Сброс плановых задач к умолчанию сразу пишет PATCH (п. 5.5 handoff): после подтверждения.
  const resetRecurrence = useCallback(async () => {
    if (!window.confirm("Сбросить настройки плановых задач к значениям по умолчанию? Правило 29–31 числа, перенос на рабочий день, рабочие дни, часовой пояс и список праздников будут заменены.")) {
      return
    }
    setResettingRecurrence(true)
    setFormError("")
    try {
      const response = await fetch(`/api/admin/settings/${encodeURIComponent(RECURRENCE_KEY)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(DEFAULTS.recurrence),
      })
      if (!response.ok) {
        const failure = await readFailure(response)
        setFormError(`${GROUP_TITLES.recurrence}: ${failure.message}`)
        return
      }
      const body = (await response.json()) as { value?: Record<string, unknown> }
      const normalized = toFormValues([{ key: RECURRENCE_KEY, title: "", value: body.value ?? {} }]).recurrence
      setValue("recurrence", normalized as never, { shouldValidate: true })
      setBaseline((current) => ({ ...current, recurrence: normalized }))
      toast.success("Плановые задачи: настройки сброшены к значениям по умолчанию.")
    } catch {
      setFormError(`${GROUP_TITLES.recurrence}: нет связи с сервером.`)
    } finally {
      setResettingRecurrence(false)
    }
  }, [setValue])

  function discard() {
    clearErrors()
    setFormError("")
    form.reset(baseline)
  }

  const submit = handleSubmit(async (data) => {
    setSaving(true)
    setFormError("")
    const saved: GroupName[] = []
    const failures: string[] = []
    let firstInvalid: FieldName | null = null
    let nextBaseline = baseline
    for (const group of changedGroups) {
      try {
        const response = await fetch(`/api/admin/settings/${encodeURIComponent(GROUP_KEYS[group])}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payloadOf(group, data)),
        })
        if (!response.ok) {
          const failure = await readFailure(response)
          const unmapped: string[] = []
          for (const issue of failure.issues) {
            const name = fieldFor(group, issue)
            if (name) {
              setError(name, { type: "server", message: issue.message ?? "Недопустимое значение" })
              firstInvalid ??= name
            } else if (issue.message) unmapped.push(issue.message)
          }
          failures.push(`${GROUP_TITLES[group]}: ${[failure.issues.length ? "проверьте отмеченные поля" : failure.message, ...unmapped].join(" ")}`)
          continue
        }
        const body = (await response.json()) as { value?: Record<string, unknown> }
        const normalized = toFormValues([{ key: GROUP_KEYS[group], title: "", value: body.value ?? {} }])[group]
        nextBaseline = { ...nextBaseline, [group]: normalized }
        setValue(group, normalized as never)
        saved.push(group)
      } catch {
        failures.push(`${GROUP_TITLES[group]}: нет связи с сервером.`)
      }
    }
    setBaseline(nextBaseline)
    setSaving(false)
    if (saved.length) toast.success(`Сохранено: ${saved.map((group) => GROUP_TITLES[group]).join(", ")}`)
    if (failures.length) {
      setFormError(failures.join(" "))
      document.getElementById("settings-top")?.scrollIntoView({ block: "start", behavior: "smooth" })
      if (firstInvalid) setFocus(firstInvalid)
    }
  })

  function addHoliday() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(holidayInput)) {
      setHolidayError("Выберите дату в календаре.")
      return
    }
    if (values.recurrence.holidays.includes(holidayInput)) {
      setHolidayError("Эта дата уже есть в списке.")
      return
    }
    if (values.recurrence.holidays.length >= 400) {
      setHolidayError("В списке не может быть больше 400 дат.")
      return
    }
    setHolidayError("")
    setValue("recurrence.holidays", [...values.recurrence.holidays, holidayInput].sort(), { shouldValidate: true })
    setHolidayInput("")
  }

  const deadlineErrors = errors.deadlines
  const holidaysError = holidayError || (errors.recurrence?.holidays as { message?: string } | undefined)?.message

  return (
    <form onSubmit={submit} noValidate className="space-y-6" aria-describedby="settings-intro">
      <header
        id="settings-top"
        className="surface-forest cabinet-forest-header scroll-mt-4 overflow-hidden rounded-2xl px-5 py-4 lg:px-6 lg:py-4"
      >
        <div className="space-y-1">
          <h1 className="font-display text-2xl leading-[1.15] tracking-tight text-[#f3f1e9] sm:text-[1.75rem]">
            Настройки протокола
          </h1>
          <p id="settings-intro" className="max-w-2xl text-sm leading-snug text-[#dce2d6]">
            Сроки, плановые задачи, правила начислений и теги почтовых ящиков. Изменения вступают в силу сразу после сохранения и фиксируются в журнале аудита.
          </p>
        </div>
      </header>

      {formError && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      <StaggerList className="space-y-4" trigger="mount">
        <SettingsGroup
          id="group-deadlines"
          icon={CalendarClock}
          title={GROUP_TITLES.deadlines}
          description="Когда считать рабочее время, за сколько напоминать исполнителю и когда сообщать руководителю о непринятой заявке."
          changed={changed.deadlines}
          hasError={Boolean(errors.deadlines)}
          onDefaults={() => applyDefaults("deadlines")}
        >
          <GroupFieldset
            legend="Рабочее время"
            hint="Эскалация непринятой заявки считается только внутри этих часов."
            error={deadlineErrors?.workStart?.message ?? deadlineErrors?.workEnd?.message}
          >
            <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
              <div className="space-y-1.5">
                <Label htmlFor="work-start">Начало</Label>
                <Input
                  id="work-start"
                  type="time"
                  className="h-11 tabular-nums"
                  aria-invalid={Boolean(deadlineErrors?.workStart)}
                  {...register("deadlines.workStart")}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="work-end">Окончание</Label>
                <Input
                  id="work-end"
                  type="time"
                  className="h-11 tabular-nums"
                  aria-invalid={Boolean(deadlineErrors?.workEnd)}
                  {...register("deadlines.workEnd")}
                />
              </div>
            </div>
          </GroupFieldset>

          <GroupFieldset
            legend="Рабочие дни"
            hint="В остальные дни недели время для эскалации не идёт."
            error={(deadlineErrors?.workDays as { message?: string } | undefined)?.message}
          >
            <div className="flex flex-wrap gap-2" role="group" aria-label="Рабочие дни недели">
              {WEEK_DAYS.map((day) => {
                const active = values.deadlines.workDays.includes(day.value)
                return (
                  <button
                    key={day.value}
                    type="button"
                    aria-pressed={active}
                    aria-label={day.full}
                    onClick={() =>
                      setValue(
                        "deadlines.workDays",
                        active
                          ? values.deadlines.workDays.filter((value) => value !== day.value)
                          : [...values.deadlines.workDays, day.value].sort((a, b) => a - b),
                        { shouldValidate: true },
                      )
                    }
                    className={cn(
                      "inline-flex min-h-11 min-w-12 items-center justify-center gap-1 rounded-full border px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      active ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card hover:bg-accent",
                    )}
                  >
                    {active && <Check className="size-3.5" aria-hidden="true" />}
                    {day.short}
                  </button>
                )
              })}
            </div>
          </GroupFieldset>

          <div className="grid gap-6 md:grid-cols-2">
            <Field
              id="unaccepted-minutes"
              label="Порог эскалации непринятой заявки"
              hint="Сколько рабочих минут заявка может оставаться непринятой исполнителем, прежде чем руководитель получит уведомление."
              error={deadlineErrors?.unacceptedMinutes?.message}
            >
              <div className="flex items-center gap-3">
                <Input
                  id="unaccepted-minutes"
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={MAX_MINUTES}
                  step={1}
                  className="h-11 max-w-36 tabular-nums"
                  aria-describedby="unaccepted-minutes-hint"
                  aria-invalid={Boolean(deadlineErrors?.unacceptedMinutes)}
                  {...register("deadlines.unacceptedMinutes", { valueAsNumber: true })}
                />
                <span className="text-sm tabular-nums text-muted-foreground">мин. = {formatMinutes(values.deadlines.unacceptedMinutes)}</span>
              </div>
            </Field>

            <Field
              id="reminder-lead"
              label="Напоминание исполнителю до срока"
              hint="За сколько минут до срока исполнения исполнитель получит напоминание."
              error={deadlineErrors?.reminderLeadMinutes?.message}
            >
              <div className="flex items-center gap-3">
                <Input
                  id="reminder-lead"
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={MAX_MINUTES}
                  step={1}
                  className="h-11 max-w-36 tabular-nums"
                  aria-describedby="reminder-lead-hint"
                  aria-invalid={Boolean(deadlineErrors?.reminderLeadMinutes)}
                  {...register("deadlines.reminderLeadMinutes", { valueAsNumber: true })}
                />
                <span className="text-sm tabular-nums text-muted-foreground">мин. = {formatMinutes(values.deadlines.reminderLeadMinutes)}</span>
              </div>
            </Field>

            <Field
              id="overdue-repeat"
              label="Повтор уведомления о просрочке"
              hint="Как часто повторять уведомление о просроченной заявке. 0 — уведомить один раз."
              error={deadlineErrors?.overdueRepeatHours?.message}
            >
              <div className="flex items-center gap-3">
                <Input
                  id="overdue-repeat"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={720}
                  step={1}
                  className="h-11 max-w-36 tabular-nums"
                  aria-describedby="overdue-repeat-hint"
                  aria-invalid={Boolean(deadlineErrors?.overdueRepeatHours)}
                  {...register("deadlines.overdueRepeatHours", { valueAsNumber: true })}
                />
                <span className="text-sm tabular-nums text-muted-foreground">ч. = {formatHours(values.deadlines.overdueRepeatHours)}</span>
              </div>
            </Field>

            <Field
              id="overdue-lookback"
              label="Окно учёта просрочки"
              hint="Просрочки старше этого окна не рассылаются: так при включении не придёт рассылка по давним заявкам."
              error={deadlineErrors?.overdueLookbackHours?.message}
            >
              <div className="flex items-center gap-3">
                <Input
                  id="overdue-lookback"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={2160}
                  step={1}
                  className="h-11 max-w-36 tabular-nums"
                  aria-describedby="overdue-lookback-hint"
                  aria-invalid={Boolean(deadlineErrors?.overdueLookbackHours)}
                  {...register("deadlines.overdueLookbackHours", { valueAsNumber: true })}
                />
                <span className="text-sm tabular-nums text-muted-foreground">ч. = {formatHours(values.deadlines.overdueLookbackHours)}</span>
              </div>
            </Field>
          </div>

          <Field
            id="deadline-zone"
            label="Часовой пояс"
            hint="По нему считаются рабочие часы и дни для контроля сроков."
            error={deadlineErrors?.timeZone?.message}
          >
            <Controller
              control={control}
              name="deadlines.timeZone"
              render={({ field }) => {
                const known = TIME_ZONES.some((zone) => zone.value === field.value)
                return (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="deadline-zone" className="h-11 w-full data-[size=default]:h-11 sm:max-w-sm" aria-describedby="deadline-zone-hint" aria-invalid={Boolean(deadlineErrors?.timeZone)}>
                      <SelectValue placeholder="Выберите часовой пояс" />
                    </SelectTrigger>
                    <SelectContent>
                      {!known && field.value && <SelectItem value={field.value}>{field.value}</SelectItem>}
                      {TIME_ZONES.map((zone) => (
                        <SelectItem key={zone.value} value={zone.value}>
                          {zone.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )
              }}
            />
          </Field>
        </SettingsGroup>

        <SettingsGroup
          id="group-recurrence"
          icon={CalendarOff}
          title={GROUP_TITLES.recurrence}
          description="Как переносятся сроки повторяющихся заявок на 29, 30 и 31 число, на выходные и праздники."
          changed={changed.recurrence}
          hasError={Boolean(errors.recurrence)}
          onDefaults={() => applyDefaults("recurrence")}
        >
          <GroupFieldset
            legend="Правило переноса 29–31 числа"
            hint="Что делать, если плановая задача назначена на 29, 30 или 31 число, а в этом месяце такого дня нет."
            error={errors.recurrence?.monthEndRule?.message}
          >
            <Controller
              control={control}
              name="recurrence.monthEndRule"
              render={({ field }) => <OptionCards name="month-end" value={field.value} onChange={field.onChange} options={MONTH_END_OPTIONS} />}
            />
          </GroupFieldset>

          <GroupFieldset
            legend="Перенос с выходных и праздников"
            hint="Что делать, если срок плановой задачи выпал на нерабочий день."
            error={errors.recurrence?.businessDayShift?.message}
          >
            <Controller
              control={control}
              name="recurrence.businessDayShift"
              render={({ field }) => <OptionCards name="business-shift" value={field.value} onChange={field.onChange} options={SHIFT_OPTIONS} />}
            />
          </GroupFieldset>

          <GroupFieldset
            legend="Рабочие дни"
            hint="На эти дни недели переносятся сроки плановых задач; остальные считаются нерабочими."
            error={(errors.recurrence?.workDays as { message?: string } | undefined)?.message}
          >
            <div className="flex flex-wrap gap-2" role="group" aria-label="Рабочие дни для плановых задач">
              {WEEK_DAYS.map((day) => {
                const active = values.recurrence.workDays.includes(day.value)
                return (
                  <button
                    key={day.value}
                    type="button"
                    aria-pressed={active}
                    aria-label={day.full}
                    onClick={() =>
                      setValue(
                        "recurrence.workDays",
                        active
                          ? values.recurrence.workDays.filter((value) => value !== day.value)
                          : [...values.recurrence.workDays, day.value].sort((a, b) => a - b),
                        { shouldValidate: true },
                      )
                    }
                    className={cn(
                      "inline-flex min-h-11 min-w-12 items-center justify-center gap-1 rounded-full border px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      active ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card hover:bg-accent",
                    )}
                  >
                    {active && <Check className="size-3.5" aria-hidden="true" />}
                    {day.short}
                  </button>
                )
              })}
            </div>
          </GroupFieldset>

          <Field
            id="recurrence-zone"
            label="Часовой пояс"
            hint="По нему считаются даты, сроки и перенос плановых задач на рабочий день."
            error={errors.recurrence?.timeZone?.message}
          >
            <Controller
              control={control}
              name="recurrence.timeZone"
              render={({ field }) => {
                const known = TIME_ZONES.some((zone) => zone.value === field.value)
                return (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger
                      id="recurrence-zone"
                      className="h-11 w-full data-[size=default]:h-11 sm:max-w-sm"
                      aria-describedby="recurrence-zone-hint"
                      aria-invalid={Boolean(errors.recurrence?.timeZone)}
                    >
                      <SelectValue placeholder="Выберите часовой пояс" />
                    </SelectTrigger>
                    <SelectContent>
                      {!known && field.value && <SelectItem value={field.value}>{field.value}</SelectItem>}
                      {TIME_ZONES.map((zone) => (
                        <SelectItem key={zone.value} value={zone.value}>
                          {zone.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )
              }}
            />
          </Field>

          <GroupFieldset
            legend="Праздничные и нерабочие дни"
            hint="Эти даты считаются нерабочими при переносе плановых задач."
            error={holidaysError}
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="space-y-1.5">
                <Label htmlFor="holiday-date">Дата</Label>
                <Input
                  id="holiday-date"
                  type="date"
                  className="h-11 tabular-nums sm:w-52"
                  value={holidayInput}
                  onChange={(event) => {
                    setHolidayInput(event.target.value)
                    setHolidayError("")
                  }}
                />
              </div>
              <Button type="button" variant="outline" size="lg" onClick={addHoliday}>
                <Plus aria-hidden="true" />
                Добавить дату
              </Button>
            </div>
            {values.recurrence.holidays.length === 0 ? (
              <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                Список пуст: нерабочими считаются только дни недели вне рабочих дней.
              </p>
            ) : (
              <ul className="flex flex-wrap gap-2" aria-label="Нерабочие даты">
                {values.recurrence.holidays.map((date) => (
                  <li key={date} className="inline-flex items-center rounded-full border bg-background pl-3.5 text-sm tabular-nums">
                    <time dateTime={date}>{formatDate(date)}</time>
                    <button
                      type="button"
                      aria-label={`Убрать дату ${formatDate(date)}`}
                      onClick={() =>
                        setValue(
                          "recurrence.holidays",
                          values.recurrence.holidays.filter((value) => value !== date),
                          { shouldValidate: true },
                        )
                      }
                      className="ml-1 inline-flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </GroupFieldset>

          <div className="flex flex-col gap-2 rounded-xl border border-dashed p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              Вернуть правило 29–31 числа, перенос, рабочие дни, часовой пояс и праздники к заводским значениям.
            </p>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 shrink-0"
              disabled={saving || resettingRecurrence}
              onClick={() => void resetRecurrence()}
            >
              <RotateCcw aria-hidden="true" />
              {resettingRecurrence ? "Сбрасываем…" : "Сбросить к умолчанию"}
            </Button>
          </div>
        </SettingsGroup>

        <SettingsGroup
          id="group-billing"
          icon={Wallet}
          title={GROUP_TITLES.billing}
          description="Как считать расход при смене тарифа, пропуске периода и какую цену брать в расчёт."
          changed={changed.billing}
          hasError={Boolean(errors.billing)}
          onDefaults={() => applyDefaults("billing")}
        >
          <GroupFieldset
            legend="Смена тарифа внутри расчётного периода"
            hint="Как делить расход, если тариф изменился в середине периода."
            error={errors.billing?.tariffSplit?.message}
          >
            <Controller
              control={control}
              name="billing.tariffSplit"
              render={({ field }) => <OptionCards name="tariff-split" value={field.value} onChange={field.onChange} options={SPLIT_OPTIONS} />}
            />
          </GroupFieldset>

          <GroupFieldset
            legend="Нет показания за предыдущий период"
            hint="Что делать, если арендатор или сотрудник не передал показание в прошлом периоде."
            error={errors.billing?.missingPeriod?.message}
          >
            <Controller
              control={control}
              name="billing.missingPeriod"
              render={({ field }) => <OptionCards name="missing-period" value={field.value} onChange={field.onChange} options={MISSING_OPTIONS} />}
            />
          </GroupFieldset>

          <GroupFieldset legend="Цена в расчёте" hint="Какую цену за единицу брать при расчёте начислений." error={errors.billing?.priceBasis?.message}>
            <Controller
              control={control}
              name="billing.priceBasis"
              render={({ field }) => <OptionCards name="price-basis" value={field.value} onChange={field.onChange} options={PRICE_OPTIONS} />}
            />
          </GroupFieldset>
        </SettingsGroup>

        <SettingsGroup
          id="group-mailboxes"
          icon={Mail}
          title={GROUP_TITLES.mailboxes}
          description="Служебные ящики УК, их цветные теги, привязанные алиасы и автопривязка входящих писем по домену отправителя."
          changed={changed.mailboxes}
          hasError={Boolean(errors.mailboxes)}
          onDefaults={() => applyDefaults("mailboxes")}
        >
          {mailEnabled ? (
            <div className="space-y-4 border-b border-border pb-6">
              <MailDomainAutolinkManager mode="global" />
            </div>
          ) : null}
          <Controller
            control={control}
            name="mailboxes.tags"
            render={({ field }) => {
              const tagsErr =
                (errors.mailboxes?.tags as { message?: string } | undefined)?.message ||
                (Array.isArray(errors.mailboxes?.tags)
                  ? errors.mailboxes.tags
                      .map((item) => item?.label?.message || item?.aliases?.message || item?.id?.message)
                      .find(Boolean)
                  : undefined)
              return (
                <MailboxTagsEditor
                  tags={field.value}
                  onChange={field.onChange}
                  error={typeof tagsErr === "string" ? tagsErr : undefined}
                />
              )
            }}
          />
        </SettingsGroup>
      </StaggerList>

      <div className="sticky bottom-0 z-20 -mx-4 border-t bg-background/95 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-xl lg:border">
        <div className="mx-auto flex max-w-3xl flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <p className={cn("items-center gap-2 text-sm", dirty ? "flex" : "hidden sm:flex")} role="status">
            {dirty ? (
              <>
                <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />
                <span>
                  Есть несохранённые изменения: <span className="font-medium">{changedGroups.map((group) => GROUP_TITLES[group]).join(", ")}</span>
                </span>
              </>
            ) : (
              <>
                <Check className="size-4 shrink-0 text-success" aria-hidden="true" />
                <span className="text-muted-foreground">Все изменения сохранены</span>
              </>
            )}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              className="min-w-0 flex-1 whitespace-normal px-3 sm:flex-none sm:whitespace-nowrap sm:px-5"
              aria-label="Отменить изменения"
              disabled={!dirty || saving}
              onClick={discard}
            >
              Отменить
            </Button>
            <Button
              type="submit"
              className="min-w-0 flex-1 whitespace-normal px-3 sm:flex-none sm:whitespace-nowrap sm:px-5"
              disabled={!dirty || saving}
            >
              <Save aria-hidden="true" />
              {saving ? "Сохраняем…" : "Сохранить"}
            </Button>
          </div>
        </div>
      </div>
    </form>
  )
}

/* ---------- Загрузка ---------- */

export function ProtocolSettings({ mailEnabled = false }: { mailEnabled?: boolean }) {
  const [initial, setInitial] = useState<FormValues | null>(null)
  const [errorMessage, setErrorMessage] = useState("")
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const response = await fetch("/api/admin/settings", { credentials: "include", cache: "no-store" })
        if (!active) return
        if (!response.ok) {
          setErrorMessage((await readFailure(response)).message.replace("Не удалось сохранить настройки.", "Не удалось загрузить настройки."))
          return
        }
        const body = (await response.json()) as { items?: SettingItem[] }
        if (active) setInitial(toFormValues(body.items ?? []))
      } catch {
        if (active) setErrorMessage("Нет связи с сервером. Повторите попытку позже.")
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [reloadKey])

  function retry() {
    setErrorMessage("")
    setInitial(null)
    setReloadKey((key) => key + 1)
  }

  return (
    <div className="mx-auto max-w-3xl">
      {initial ? (
        <Reveal trigger="mount">
          <SettingsForm initial={initial} mailEnabled={mailEnabled} />
        </Reveal>
      ) : errorMessage ? (
        <section className="space-y-4" aria-labelledby="settings-error-title">
          <h1 id="settings-error-title" className="font-display text-2xl leading-tight tracking-tight text-foreground sm:text-3xl">
            Настройки протокола
          </h1>
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="flex items-start gap-2 text-destructive">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </p>
            <Button variant="outline" size="lg" className="w-full sm:w-auto" onClick={retry}>
              <RotateCw aria-hidden="true" />
              Повторить
            </Button>
          </div>
        </section>
      ) : (
        <section className="skeleton-delayed space-y-4" aria-busy="true" aria-labelledby="settings-loading-title">
          <h1 id="settings-loading-title" className="flex items-center gap-2 font-display text-2xl leading-tight tracking-tight text-foreground sm:text-3xl">
            <Settings2 className="size-6 text-primary" aria-hidden="true" />
            Настройки протокола
          </h1>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} variant="shimmer" className="h-40 w-full rounded-xl" />
          ))}
        </section>
      )}
    </div>
  )
}

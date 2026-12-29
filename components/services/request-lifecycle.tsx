"use client"

import { useCallback, useRef, useState } from "react"
import {
  Building2,
  Camera,
  CheckCircle2,
  CircleDot,
  Clock,
  FileCheck2,
  UserCheck,
  Wrench,
  type LucideIcon,
} from "lucide-react"
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge"
import { cn } from "@/lib/utils"

interface LifecycleStage {
  id: string
  tabLabel: string
  statusLabel: string
  tone: StatusTone
  icon: LucideIcon
  summary: string
  actor: string
  timeLabel: string
  artifactTitle: string
  artifactLines: readonly string[]
  log: readonly { time: string; text: string }[]
}

const STAGES: readonly LifecycleStage[] = [
  {
    id: "new",
    tabLabel: "Новая",
    statusLabel: "Новая",
    tone: "info",
    icon: CircleDot,
    summary: "Обращение зарегистрировано, присвоен сквозной номер и отправлено уведомление руководителю эксплуатации.",
    actor: "Диспетчерская ООО «УК ЭТРО»",
    timeLabel: "09:14",
    artifactTitle: "Карточка обращения № 1048",
    artifactLines: [
      "Помещение: Корпус 2, 3 этаж, переговорная",
      "Направление: Инженерное обслуживание",
      "Уведомление заявителю отправлено с номером заявки",
    ],
    log: [
      { time: "09:14", text: "Обращение № 1048 создано и принято в очередь подразделения." },
    ],
  },
  {
    id: "in-progress",
    tabLabel: "В работе",
    statusLabel: "В работе",
    tone: "warning",
    icon: Wrench,
    summary: "Руководитель назначил дежурного электромонтёра и указал нормативный срок; мастер принял заявку на телефоне.",
    actor: "Мастер эксплуатации · участок № 2",
    timeLabel: "09:42",
    artifactTitle: "Назначение и контроль срока",
    artifactLines: [
      "Исполнитель: штатный электромонтёр ООО «УК ЭТРО»",
      "Срок исполнения фиксируется по рабочему времени Новосибирска",
      "Комплектующие проверены на складе службы эксплуатации",
    ],
    log: [
      { time: "09:14", text: "Обращение № 1048 зарегистрировано." },
      { time: "09:28", text: "Назначен исполнитель и нормативный срок исполнения." },
      { time: "09:42", text: "Мастер принял заявку и приступил к замене светильника." },
    ],
  },
  {
    id: "photo-report",
    tabLabel: "Фотоотчёт мастера",
    statusLabel: "Фотоотчёт",
    tone: "payment",
    icon: Camera,
    summary: "Мастер снял результат прямо на объекте: фото «до» и «после» и перечень работ прикрепляются к карточке.",
    actor: "Полевой кабинет мастера",
    timeLabel: "10:35",
    artifactTitle: "Фотоотчёт «до / после»",
    artifactLines: [
      "Фото «до»: демонтаж неисправного светодиодного светильника",
      "Фото «после»: установлен новый блок, проверена линия питания",
      "Материалы и время зафиксированы в карточке заявки",
    ],
    log: [
      { time: "09:14", text: "Обращение № 1048 зарегистрировано." },
      { time: "09:42", text: "Мастер приступил к работам в переговорной." },
      { time: "10:35", text: "Загружены 2 фотографии («до» и «после») и комментарий мастера." },
    ],
  },
  {
    id: "done",
    tabLabel: "Выполнено и закрыто актом",
    statusLabel: "Выполнено",
    tone: "success",
    icon: CheckCircle2,
    summary: "Работы проверены и приняты: фотоотчёт и закрывающий акт сохраняются в истории помещения.",
    actor: "Приёмка и архив истории",
    timeLabel: "11:05",
    artifactTitle: "Акт и история объекта",
    artifactLines: [
      "Статус «Выполнено», заявка закрыта с отметкой о приёмке",
      "Фотоотчёт и акт доступны арендатору и руководителю",
      "История обслуживания сохранена за корпусом и помещением",
    ],
    log: [
      { time: "09:14", text: "Обращение № 1048 зарегистрировано." },
      { time: "09:42", text: "Мастер выполнил замену и проверку светильника." },
      { time: "10:35", text: "Приложен фотоотчёт «до» и «после»." },
      { time: "11:05", text: "Работы приняты, заявка закрыта актом." },
    ],
  },
] as const

/**
 * Интерактивная сцена «Жизнь заявки» на витрине услуг (DESIGN.md, PR 3):
 * - 4 стадии на 10-тоновой матрице статусов без жёлтого и без автоциклов (WCAG 2.2.2);
 * - Клавиатурная навигация стрелками (← / → / Home / End) по WAI-ARIA tablist;
 * - Честная пометка «Пример заявки» без ПДн;
 * - При prefers-reduced-motion: reduce — статичная раскадровка всех 4 стадий без анимаций.
 */
export function RequestLifecycleScene() {
  const [activeIndex, setActiveIndex] = useState(0)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

  const selectIndex = useCallback((nextIndex: number, focus = false) => {
    const clamped = (nextIndex + STAGES.length) % STAGES.length
    setActiveIndex(clamped)
    if (focus) {
      tabRefs.current[clamped]?.focus()
    }
  }, [])

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (event.key === "ArrowRight") {
        event.preventDefault()
        selectIndex(index + 1, true)
      } else if (event.key === "ArrowLeft") {
        event.preventDefault()
        selectIndex(index - 1, true)
      } else if (event.key === "Home") {
        event.preventDefault()
        selectIndex(0, true)
      } else if (event.key === "End") {
        event.preventDefault()
        selectIndex(STAGES.length - 1, true)
      }
    },
    [selectIndex],
  )

  const activeStage = STAGES[activeIndex]

  return (
    <section
      aria-labelledby="request-lifecycle-heading"
      data-testid="request-lifecycle"
      className="border-b border-border/70 bg-surface-1/60 py-12 sm:py-16"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <h2
              id="request-lifecycle-heading"
              className="font-display text-3xl leading-tight tracking-tight text-foreground sm:text-4xl"
            >
              Как проходит заявка в службе эксплуатации
            </h2>
            <p className="mt-2 text-base leading-relaxed text-muted-foreground">
              Каждый этап фиксируется в единой карточке — от регистрации обращения до фотоотчёта и закрывающего акта.
            </p>
          </div>
          <p className="shrink-0 text-sm font-medium text-brass">
            Пример заявки · без персональных данных
          </p>
        </div>

        {/* Интерактивный режим (motion-safe): переключатель 4 стадий без автоцикла */}
        <div className="mt-8 motion-reduce:hidden">
          <div
            role="tablist"
            aria-label="Стадии исполнения заявки"
            className="flex gap-2 overflow-x-auto border-b border-border pb-3"
          >
            {STAGES.map((stage, index) => {
              const selected = index === activeIndex
              const StageIcon = stage.icon
              return (
                <button
                  key={stage.id}
                  ref={(node) => {
                    tabRefs.current[index] = node
                  }}
                  id={`lifecycle-tab-${stage.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => selectIndex(index)}
                  onKeyDown={(event) => handleKeyDown(event, index)}
                  className={cn(
                    "relative inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium outline-none transition-[background-color,border-color,color] duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    selected
                      ? "border-primary bg-primary text-primary-foreground shadow-xs"
                      : "border-border bg-surface-3 text-foreground hover:border-primary/45 hover:bg-accent/45",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "inline-flex size-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                      selected
                        ? "bg-primary-foreground text-primary"
                        : "bg-surface-sunken text-muted-foreground",
                    )}
                  >
                    {index + 1}
                  </span>
                  <StageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">{stage.tabLabel}</span>
                </button>
              )
            })}
          </div>

          <div
            role="tabpanel"
            aria-labelledby={`lifecycle-tab-${activeStage.id}`}
            tabIndex={0}
            className="mt-6 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <div className="surface-3 grid gap-6 rounded-2xl border border-border p-5 sm:p-7 lg:grid-cols-[1.25fr_1fr] lg:items-start">
              {/* Левая часть: демонстрационная карточка заявки */}
              <div className="min-w-0 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-4">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-sm font-medium text-muted-foreground tabular-nums">
                      № 1048
                    </span>
                    <StatusBadge
                      tone={activeStage.tone}
                      icon={activeStage.icon}
                      className="px-3 py-1 text-[13px]"
                    >
                      {activeStage.statusLabel}
                    </StatusBadge>
                  </div>
                  <span className="text-sm text-muted-foreground">Пример заявки</span>
                </div>

                <div>
                  <h3 className="text-lg font-semibold leading-snug text-foreground">
                    Замена светильника в переговорной
                  </h3>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <Building2 className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                      Корпус 2, 3 этаж
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <UserCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      {activeStage.actor}
                    </span>
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Clock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      {activeStage.timeLabel}
                    </span>
                  </p>
                </div>

                <p className="max-w-[65ch] text-base leading-relaxed text-foreground">
                  {activeStage.summary}
                </p>

                <div className="border-t border-border/70 pt-4">
                  <p className="text-sm font-semibold text-foreground">{activeStage.artifactTitle}</p>
                  <ul className="mt-2.5 space-y-2 text-sm text-muted-foreground">
                    {activeStage.artifactLines.map((line) => (
                      <li key={line} className="flex items-start gap-2">
                        <FileCheck2
                          className="mt-0.5 h-4 w-4 shrink-0 text-brass"
                          aria-hidden="true"
                        />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Правая часть: журнал прохождения по этапам */}
              <div className="border-t border-border/70 pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                <p className="text-sm font-semibold text-foreground">Журнал заявки</p>
                <ol className="mt-4 space-y-3.5">
                  {activeStage.log.map((entry, idx) => (
                    <li key={`${entry.time}-${idx}`} className="flex items-start gap-3 text-sm">
                      <span className="mt-0.5 shrink-0 font-mono text-[13px] font-medium text-brass tabular-nums">
                        {entry.time}
                      </span>
                      <span className="leading-relaxed text-muted-foreground">{entry.text}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </div>

        {/* Статичный показ при prefers-reduced-motion: reduce */}
        <div className="mt-8 hidden gap-4 sm:grid-cols-2 lg:grid-cols-4 motion-reduce:grid">
          {STAGES.map((stage) => (
            <article
              key={stage.id}
              className="surface-3 flex flex-col gap-3 rounded-2xl border border-border p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <StatusBadge tone={stage.tone} icon={stage.icon} className="px-2.5 py-1 text-[13px]">
                  {stage.statusLabel}
                </StatusBadge>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {stage.timeLabel}
                </span>
              </div>
              <h3 className="text-base font-semibold text-foreground">{stage.tabLabel}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">{stage.summary}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

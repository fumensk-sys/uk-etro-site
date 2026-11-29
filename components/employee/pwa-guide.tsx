"use client"

/**
 * Блок профиля «Установка приложения и уведомления» (ТЗ 2.2, 3.3):
 * инструкция «На главный экран» для Android и iPhone/iPad + управление web-push.
 */
import { useState, useSyncExternalStore } from "react"
import { CheckCircle2 } from "lucide-react"
import { PushSettings } from "@/components/notifications/push-settings"
import { cn } from "@/lib/utils"

type Platform = "android" | "ios"
type Env = "server" | "installed" | Platform

const TABS: { id: Platform; label: string }[] = [
  { id: "android", label: "Android" },
  { id: "ios", label: "iPhone и iPad" },
]

const STEPS: Record<Platform, string[]> = {
  android: [
    "Откройте кабинет в браузере Chrome.",
    "Нажмите меню «⋮» в правом верхнем углу.",
    "Выберите «Установить приложение» или «Добавить на главный экран».",
    "Подтвердите: значок «ЭТРО Задания» появится на главном экране.",
  ],
  ios: [
    "Откройте кабинет в браузере Safari.",
    "Нажмите «Поделиться»: на iPhone кнопка внизу экрана, на iPad — вверху.",
    "Прокрутите список и выберите «На экран „Домой“».",
    "Нажмите «Добавить» и дальше открывайте кабинет с нового значка.",
  ],
}

function readEnv(): Env {
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  if (standalone) return "installed"
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ? "ios" : "android"
}

function subscribeEnv(onChange: () => void) {
  const query = window.matchMedia?.("(display-mode: standalone)")
  query?.addEventListener?.("change", onChange)
  return () => query?.removeEventListener?.("change", onChange)
}

function InstallGuide() {
  const env = useSyncExternalStore<Env>(subscribeEnv, readEnv, () => "server")
  const [picked, setPicked] = useState<Platform | null>(null)

  if (env === "server") {
    return <div className="h-48 animate-pulse rounded-xl bg-muted" role="status" aria-busy="true" aria-label="Загружаем инструкцию" />
  }

  if (env === "installed") {
    return (
      <p className="flex items-start gap-2 rounded-xl bg-accent p-3.5 text-base text-accent-foreground" data-testid="pwa-installed">
        <CheckCircle2 className="mt-0.5 h-5 w-5 flex-none" aria-hidden />
        <span>
          <span className="font-semibold">Приложение установлено.</span> Вы открыли кабинет с главного экрана: задания открываются одним касанием.
        </span>
      </p>
    )
  }

  const active: Platform = picked ?? env

  return (
    <div className="flex flex-col gap-3" data-testid="pwa-install-guide">
      <p className="text-base text-muted-foreground">Добавьте кабинет на главный экран телефона, чтобы открывать задания как обычное приложение.</p>
      <div role="tablist" aria-label="Тип телефона" className="grid grid-cols-2 gap-2 rounded-full bg-muted p-1">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`pwa-tab-${tab.id}`}
            aria-selected={active === tab.id}
            aria-controls={`pwa-panel-${tab.id}`}
            onClick={() => setPicked(tab.id)}
            className={cn(
              "min-h-11 rounded-full px-3 text-base font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
              active === tab.id ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-background",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`pwa-panel-${active}`} aria-labelledby={`pwa-tab-${active}`}>
        <ol className="flex flex-col gap-3">
          {STEPS[active].map((text, index) => (
            <li key={text} className="flex items-start gap-3 text-base">
              <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-accent font-semibold text-accent-foreground" aria-hidden>
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 pt-0.5">{text}</span>
            </li>
          ))}
        </ol>
        {active === "ios" && (
          <p className="mt-3 rounded-xl bg-accent p-3.5 text-base text-accent-foreground">
            На iPhone и iPad уведомления работают только из установленного приложения: сначала добавьте кабинет на экран «Домой».
          </p>
        )}
      </div>
    </div>
  )
}

export function PwaGuide() {
  return (
    <section className="rounded-2xl border border-border bg-card p-4" aria-labelledby="pwa-guide-title" data-testid="pwa-guide">
      <h2 id="pwa-guide-title" className="text-lg font-semibold">
        Установка приложения и уведомления
      </h2>

      <div className="mt-4">
        <InstallGuide />
      </div>

      <div className="mt-6 border-t border-border pt-4">
        <PushSettings variant="card" />
      </div>
    </section>
  )
}

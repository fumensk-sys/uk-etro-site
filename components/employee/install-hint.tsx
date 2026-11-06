"use client"

import { useEffect, useState } from "react"
import { Download, X } from "lucide-react"

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

const DISMISS_KEY = "uketro-employee-install-dismissed"

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1"
  } catch {
    return false
  }
}

/** Подсказка установить кабинет на главный экран (ТЗ 2.2). Не показывается в установленном приложении. */
export function InstallHint() {
  const [visible, setVisible] = useState(false)
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null)
  const [isIos, setIsIos] = useState(false)

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    if (standalone || readDismissed()) return
    // Safari на iPhone не присылает beforeinstallprompt: подсказку показываем после гидратации.
    const iosTimer = /iphone|ipad|ipod/i.test(navigator.userAgent)
      ? window.setTimeout(() => {
          setIsIos(true)
          setVisible(true)
        }, 0)
      : undefined
    const onPrompt = (event: Event) => {
      event.preventDefault()
      setPromptEvent(event as InstallPromptEvent)
      setVisible(true)
    }
    window.addEventListener("beforeinstallprompt", onPrompt)
    return () => {
      window.clearTimeout(iosTimer)
      window.removeEventListener("beforeinstallprompt", onPrompt)
    }
  }, [])

  if (!visible) return null

  const dismiss = () => {
    setVisible(false)
    try {
      window.localStorage.setItem(DISMISS_KEY, "1")
    } catch {
      // без хранилища подсказка просто появится снова
    }
  }

  return (
    <aside className="flex items-start gap-3 rounded-2xl bg-accent p-3.5 text-sm text-accent-foreground">
      <Download className="mt-0.5 h-5 w-5 flex-none" aria-hidden />
      <div className="min-w-0 flex-1">
        <p>Установите кабинет на главный экран телефона: задания будут открываться одним касанием.</p>
        {promptEvent ? (
          <button
            type="button"
            className="mt-2 font-semibold underline underline-offset-4"
            onClick={async () => {
              await promptEvent.prompt()
              await promptEvent.userChoice.catch(() => null)
              setPromptEvent(null)
              setVisible(false)
            }}
          >
            Установить
          </button>
        ) : isIos ? (
          <p className="mt-1 text-accent-foreground/80">В Safari нажмите «Поделиться», затем «На экран „Домой“».</p>
        ) : null}
      </div>
      <button type="button" onClick={dismiss} aria-label="Скрыть подсказку" className="-m-1 rounded-md p-1">
        <X className="h-5 w-5" aria-hidden />
      </button>
    </aside>
  )
}

"use client"

/**
 * Настройка веб-уведомлений на этом устройстве (ТЗ 3.3.4): только по явному
 * нажатию, с возможностью отписаться. Без push кабинет работает полностью —
 * уведомления есть в ленте и на почте (ТЗ 3.3.5).
 */
import { useEffect, useState } from "react"
import { Bell, BellOff, BellRing } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { pushRegistration } from "./push-registration"

type State =
  | { kind: "loading" }
  | { kind: "unsupported"; reason: "browser" | "ios-not-installed" }
  | { kind: "not-configured" }
  | { kind: "denied" }
  | { kind: "off"; publicKey: string }
  | { kind: "on"; publicKey: string; endpoint: string }

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
}

function isStandalone() {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration()
  return registration ? registration.pushManager.getSubscription() : null
}

async function postJson(url: string, body: unknown) {
  return fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

type CardViewProps = {
  state: State
  busy: boolean
  message: string
  onEnable: (publicKey: string) => Promise<void>
  onDisable: (publicKey: string, endpoint: string) => Promise<void>
}

/** Крупная версия для кабинета сотрудника: статус, понятное пояснение и кнопки ≥48px. */
function CardView({ state, busy, message, onEnable, onDisable }: CardViewProps) {
  if (state.kind === "loading") {
    return <div className="h-24 animate-pulse rounded-xl bg-muted" role="status" aria-busy="true" aria-label="Проверяем уведомления" />
  }

  const status = {
    unsupported: { icon: BellOff, label: "Уведомления не поддерживаются", tone: "text-muted-foreground" },
    "not-configured": { icon: BellOff, label: "Уведомления недоступны", tone: "text-muted-foreground" },
    denied: { icon: BellOff, label: "Уведомления запрещены в браузере", tone: "text-warning" },
    off: { icon: BellOff, label: "Уведомления выключены", tone: "text-muted-foreground" },
    on: { icon: BellRing, label: "Уведомления включены", tone: "text-success" },
  }[state.kind]
  const StatusIcon = status.icon
  const quiet = message.startsWith("Уведомления на этом устройстве")

  return (
    <div className="flex flex-col gap-3 text-base">
      <h3 className={`flex items-center gap-2 text-base font-semibold ${status.tone}`}>
        <StatusIcon className="h-5 w-5 flex-none" aria-hidden />
        <span>{status.label}</span>
      </h3>

      {state.kind === "unsupported" && (
        <p className="text-muted-foreground">
          {state.reason === "ios-not-installed"
            ? "Пока кабинет не установлен на экран «Домой». Задания всё равно видны в приложении."
            : "Этот браузер не поддерживает веб-уведомления. Попробуйте Chrome на Android. Задания всё равно видны в приложении."}
        </p>
      )}
      {state.kind === "not-configured" && (
        <p className="text-muted-foreground">Сейчас они не подключены к этому устройству. Задания всё равно видны в приложении.</p>
      )}
      {state.kind === "denied" && (
        <div className="text-muted-foreground">
          <p>Вы запретили уведомления для этого сайта, поэтому включить их кнопкой нельзя. Чтобы разрешить:</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Android, Chrome: значок рядом с адресом сайта → «Разрешения» → «Уведомления» → «Разрешить».</li>
            <li>iPhone и iPad: «Настройки» → «Уведомления» → «ЭТРО Задания» → «Допуск уведомлений».</li>
          </ul>
          <p className="mt-2">После этого обновите страницу. Задания всё равно видны в приложении.</p>
        </div>
      )}
      {state.kind === "off" && (
        <>
          <p className="text-muted-foreground">
            Уведомление короткое, без подробностей: подробности вы увидите в кабинете. Браузер спросит разрешение только после нажатия кнопки.
          </p>
          <Button size="lg" className="w-full sm:w-auto" disabled={busy} onClick={() => void onEnable(state.publicKey)}>
            <Bell aria-hidden />
            Включить уведомления
          </Button>
        </>
      )}
      {state.kind === "on" && (
        <>
          <p className="text-muted-foreground">После выхода из кабинета уведомления на это устройство приходить перестанут.</p>
          <Button size="lg" variant="outline" className="w-full sm:w-auto" disabled={busy} onClick={() => void onDisable(state.publicKey, state.endpoint)}>
            <BellOff aria-hidden />
            Отключить
          </Button>
        </>
      )}
      {message && (
        <p role="status" className={quiet ? "sr-only" : "font-medium"}>
          {message}
        </p>
      )}
    </div>
  )
}

export function PushSettings({ variant = "default" }: { variant?: "default" | "card" } = {}) {
  const [state, setState] = useState<State>({ kind: "loading" })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")

  useEffect(() => {
    let active = true
    async function detect() {
      const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
      if (!supported) {
        if (active) setState({ kind: "unsupported", reason: isIos() && !isStandalone() ? "ios-not-installed" : "browser" })
        return
      }
      try {
        const response = await fetch("/api/push/config", { credentials: "include", cache: "no-store" })
        const body = (await response.json().catch(() => ({}))) as { enabled?: boolean; publicKey?: string | null }
        if (!active) return
        if (!response.ok || !body.enabled || !body.publicKey) {
          setState({ kind: "not-configured" })
          return
        }
        if (Notification.permission === "denied") {
          setState({ kind: "denied" })
          return
        }
        const subscription = await currentSubscription()
        if (!active) return
        setState(subscription ? { kind: "on", publicKey: body.publicKey, endpoint: subscription.endpoint } : { kind: "off", publicKey: body.publicKey })
      } catch {
        if (active) setState({ kind: "not-configured" })
      }
    }
    void detect()
    return () => {
      active = false
    }
  }, [])

  async function enable(publicKey: string) {
    setBusy(true)
    setMessage("")
    try {
      // Разрешение запрашивается только по нажатию — явное согласие (ТЗ 3.3.4).
      const permission = await Notification.requestPermission()
      if (permission !== "granted") {
        setState(permission === "denied" ? { kind: "denied" } : { kind: "off", publicKey })
        return
      }
      const registration = await pushRegistration(navigator.serviceWorker, window.location.pathname)
      await navigator.serviceWorker.ready
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) }))
      const response = await postJson("/api/push/subscribe", subscription.toJSON())
      if (!response.ok) {
        await subscription.unsubscribe().catch(() => false)
        setMessage("Не удалось включить уведомления. Повторите попытку позже.")
        return
      }
      setState({ kind: "on", publicKey, endpoint: subscription.endpoint })
      setMessage("Уведомления на этом устройстве включены.")
    } catch {
      setMessage("Браузер не разрешил подписку. Проверьте настройки уведомлений.")
    } finally {
      setBusy(false)
    }
  }

  async function disable(publicKey: string, endpoint: string) {
    setBusy(true)
    setMessage("")
    try {
      await postJson("/api/push/unsubscribe", { endpoint })
      const subscription = await currentSubscription()
      await subscription?.unsubscribe()
      setState({ kind: "off", publicKey })
      setMessage("Уведомления на этом устройстве отключены.")
    } catch {
      setMessage("Не удалось отключить уведомления. Повторите попытку позже.")
    } finally {
      setBusy(false)
    }
  }

  if (variant === "card") return <CardView state={state} busy={busy} message={message} onEnable={enable} onDisable={disable} />

  if (state.kind === "loading") {
    return <Skeleton variant="shimmer" className="h-20 w-full rounded-xl" role="status" aria-busy="true" aria-label="Проверяем веб-уведомления" />
  }
  if (state.kind === "not-configured") return null

  const status = {
    unsupported: { icon: BellOff, label: "Не поддерживаются этим браузером", bar: "border-l-border", tone: "text-muted-foreground" },
    denied: { icon: BellOff, label: "Запрещены в браузере", bar: "border-l-warning", tone: "text-warning" },
    off: { icon: BellOff, label: "Выключены", bar: "border-l-border", tone: "text-muted-foreground" },
    on: { icon: BellRing, label: "Включены", bar: "border-l-success", tone: "text-success" },
  }[state.kind]
  const StatusIcon = status.icon

  return (
    <div className={`rounded-xl border border-l-4 bg-card p-4 text-sm shadow-sm ${status.bar}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="font-medium">Веб-уведомления на этом устройстве</p>
          <p className={`flex items-center gap-1.5 font-semibold ${status.tone}`}>
            <StatusIcon className="size-4 shrink-0" aria-hidden />
            {status.label}
          </p>
        </div>
        {state.kind === "off" && (
          <Button size="lg" className="w-full sm:w-auto" disabled={busy} onClick={() => void enable(state.publicKey)}>
            <Bell aria-hidden />
            Включить уведомления
          </Button>
        )}
        {state.kind === "on" && (
          <Button size="lg" variant="outline" className="w-full sm:w-auto" disabled={busy} onClick={() => void disable(state.publicKey, state.endpoint)}>
            <BellOff aria-hidden />
            Отключить
          </Button>
        )}
      </div>
      {state.kind === "unsupported" && (
        <p className="mt-2 text-muted-foreground">
          {state.reason === "ios-not-installed"
            ? "На iPhone и iPad уведомления работают после установки кабинета на экран «Домой»: «Поделиться» → «На экран „Домой“», затем откройте кабинет с главного экрана."
            : "Этот браузер не поддерживает веб-уведомления."}{" "}
          Все события доступны в ленте ниже и на почте.
        </p>
      )}
      {state.kind === "denied" && (
        <p className="mt-2 text-muted-foreground">
          Вы запретили уведомления для этого сайта. Разрешите их в настройках браузера (значок рядом с адресом сайта) и обновите страницу. Пока они запрещены, события приходят
          в ленту ниже и на почту.
        </p>
      )}
      {state.kind === "off" && (
        <p className="mt-2 text-muted-foreground">
          Браузер спросит разрешение только после нажатия кнопки. На устройство приходит короткое уведомление без подробностей — подробности вы увидите в кабинете после входа.
        </p>
      )}
      {state.kind === "on" && (
        <p className="mt-2 text-muted-foreground">
          Приходит только короткое уведомление без подробностей. После выхода из кабинета уведомления на это устройство приходить перестанут.
        </p>
      )}
      {message && (
        <p role="status" className="mt-2 font-medium">
          {message}
        </p>
      )}
    </div>
  )
}

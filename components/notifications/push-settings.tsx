"use client"

/**
 * Настройка веб-уведомлений на этом устройстве (ТЗ 3.3.4): только по явному
 * нажатию, с возможностью отписаться. Без push кабинет работает полностью —
 * уведомления есть в ленте и на почте (ТЗ 3.3.5).
 */
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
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

export function PushSettings() {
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

  if (state.kind === "loading" || state.kind === "not-configured") return null

  return (
    <div className="rounded-xl border p-4 text-sm">
      <p className="font-medium">Уведомления на этом устройстве</p>
      {state.kind === "unsupported" && (
        <p className="mt-1 text-muted-foreground">
          {state.reason === "ios-not-installed"
            ? "На iPhone и iPad уведомления работают после установки кабинета на экран «Домой»: «Поделиться» → «На экран „Домой“», затем откройте кабинет с главного экрана."
            : "Этот браузер не поддерживает веб-уведомления. Все уведомления доступны в ленте и на почте."}
        </p>
      )}
      {state.kind === "denied" && (
        <p className="mt-1 text-muted-foreground">
          Уведомления запрещены в настройках браузера. Разрешите их для этого сайта, если хотите получать их на устройство.
        </p>
      )}
      {state.kind === "off" && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <p className="text-muted-foreground">Короткое уведомление без подробностей; подробности — в кабинете после входа.</p>
          <Button size="sm" disabled={busy} onClick={() => void enable(state.publicKey)}>
            Включить
          </Button>
        </div>
      )}
      {state.kind === "on" && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <p className="text-muted-foreground">Включены. После выхода из кабинета уведомления на это устройство приходить перестанут.</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void disable(state.publicKey, state.endpoint)}>
            Отключить
          </Button>
        </div>
      )}
      {message && (
        <p role="status" className="mt-2">
          {message}
        </p>
      )}
    </div>
  )
}

"use client"

import { useEffect, useState } from "react"

/**
 * Определяет, открыта ли на смартфоне экранная клавиатура (через visualViewport).
 * Используется для скрытия закреплённых нижних панелей, чтобы они не перекрывали поля ввода.
 */
export function useKeyboardFlag(): boolean {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (typeof window === "undefined") return
    const viewport = window.visualViewport
    if (!viewport) return

    let baseline = Math.max(window.innerHeight, viewport.height)

    const update = () => {
      const current = viewport.height
      if (current > baseline) baseline = current
      const activeTag = document.activeElement?.tagName?.toUpperCase()
      const focusedInput = activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT"
      const heightDrop = baseline - current
      const isOpen = focusedInput && heightDrop > 150 && current < baseline * 0.82
      setOpen(isOpen)
      document.documentElement.dataset.keyboardOpen = isOpen ? "true" : "false"
    }

    const onFocusOut = () => {
      window.setTimeout(update, 80)
    }

    viewport.addEventListener("resize", update)
    window.addEventListener("focusin", update)
    window.addEventListener("focusout", onFocusOut)

    return () => {
      viewport.removeEventListener("resize", update)
      window.removeEventListener("focusin", update)
      window.removeEventListener("focusout", onFocusOut)
      delete document.documentElement.dataset.keyboardOpen
    }
  }, [])

  return open
}

"use client"

import { useLayoutEffect, useRef } from "react"
import { Input } from "@/components/ui/input"
import { caretAfterDigits, digitsBeforeCaret, formatRuPhone, parseRuPhoneDigits, removeDigitAt } from "@/lib/phone"
import { cn } from "@/lib/utils"

type PhoneInputProps = Omit<React.ComponentProps<typeof Input>, "type" | "value" | "onChange"> & {
  value: string
  onChange: (value: string) => void
}

/**
 * Поле телефона с жёсткой маской `+7 (XXX) XXX-XX-XX`.
 *
 * Пользователь вводит только цифры: код страны подставляется сам, `8` в начале заменяется на `7`.
 * Вставка нормализуется, Backspace/Delete по скобкам и дефисам удаляет ближайшую цифру,
 * а не форматирующий символ, поэтому курсор не «застревает».
 */
export function PhoneInput({ value, onChange, className, onFocus, onBlur, onPaste, onKeyDown, ...props }: PhoneInputProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const pendingCaret = useRef<number | null>(null)
  const display = formatRuPhone(value)

  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input || pendingCaret.current === null) return
    const position = caretAfterDigits(input.value, pendingCaret.current)
    input.setSelectionRange(position, position)
    pendingCaret.current = null
  }, [display])

  function moveCaret(digits: string) {
    const next = formatRuPhone(digits)
    onChange(next)
    pendingCaret.current = next ? digits.length : 0
  }

  return (
    <Input
      {...props}
      ref={inputRef}
      type="tel"
      inputMode="tel"
      autoComplete="tel"
      placeholder="+7 (___) ___-__-__"
      value={display}
      className={cn("tabular-nums", className)}
      onFocus={(event) => {
        // Префикс виден сразу при фокусе, но пустое поле не проходит обязательную проверку.
        if (!event.currentTarget.value) onChange("+7 ")
        onFocus?.(event)
      }}
      onBlur={(event) => {
        if (parseRuPhoneDigits(event.currentTarget.value) === "7") onChange("")
        onBlur?.(event)
      }}
      onChange={(event) => {
        const input = event.currentTarget
        const before = digitsBeforeCaret(input.value, input.selectionStart ?? input.value.length)
        const digits = parseRuPhoneDigits(input.value)
        onChange(formatRuPhone(digits))
        pendingCaret.current = Math.min(before, digits.length)
      }}
      onPaste={(event) => {
        const pasted = event.clipboardData.getData("text")
        const digits = parseRuPhoneDigits(pasted)
        // Вставка полного номера заменяет значение целиком, а не дописывается к префиксу.
        if (digits.length >= 10) {
          event.preventDefault()
          moveCaret(digits)
          return
        }
        onPaste?.(event)
      }}
      onKeyDown={(event) => {
        if (event.key === "Backspace" || event.key === "Delete") {
          const input = event.currentTarget
          const start = input.selectionStart ?? 0
          const end = input.selectionEnd ?? start
          if (start === end) {
            const backward = event.key === "Backspace"
            const neighbour = backward ? input.value[start - 1] : input.value[start]
            const digits = parseRuPhoneDigits(input.value)
            const before = digitsBeforeCaret(input.value, start)
            if (neighbour !== undefined && !/\d/.test(neighbour)) {
              // Курсор стоит после скобки, пробела или дефиса — удаляем цифру, иначе символ
              // вернётся при форматировании и клавиша будет казаться нерабочей.
              event.preventDefault()
              if (backward) {
                if (before <= 1) {
                  if (digits.length <= 1) onChange("")
                  return
                }
                moveCaret(removeDigitAt(digits, before - 1))
              } else {
                if (before >= digits.length) return
                moveCaret(removeDigitAt(digits, before))
              }
              return
            }
            // Код страны не удаляется: поле всегда остаётся телефоном России.
            if (backward && before <= 1) {
              event.preventDefault()
              return
            }
          }
        }
        onKeyDown?.(event)
      }}
    />
  )
}

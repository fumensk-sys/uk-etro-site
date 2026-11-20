import type { DueState } from "@/lib/employee/tasks"

/** Якорь блока «Фото до / после»: на него ведёт кнопка «Добавить фото» в панели действий. */
export const PHOTO_REPORT_ID = "photo-report"

/** Левая кромка карточки задания красится только по сроку; статус показывает пилюля. */
export function dueStripeClass(due: DueState): string {
  if (due === "overdue") return "bg-destructive"
  if (due === "today") return "bg-warning"
  return "bg-border"
}

/** Российский номер (+7/8 и 10 цифр) показываем как +7 (XXX) XXX-XX-XX; остальные форматы — как есть. */
export function formatPhoneRu(raw: string): string {
  const trimmed = raw.trim()
  const digits = trimmed.replace(/\D/g, "")
  const national =
    digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8")) && /^(\+|7|8)/.test(trimmed)
      ? digits.slice(1)
      : null
  if (!national) return trimmed
  return `+7 (${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6, 8)}-${national.slice(8, 10)}`
}

/** Помещение приходит строкой «номер · название»: название нужно, только если оно не повторяет номер. */
export function splitPremise(premise: string): { number: string; title: string } {
  const [number, ...rest] = premise.split(" · ")
  const title = rest.join(" · ")
  return { number, title: title && title !== number && title !== `Помещение ${number}` ? title : "" }
}

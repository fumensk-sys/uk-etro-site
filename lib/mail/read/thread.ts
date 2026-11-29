/**
 * Ключ цепочки письма для списка переписки (п. 5.4 handoff): вычисляется на сервере, чтобы UI
 * не разбирал «Re:/Fwd:» самостоятельно. Основа — нормализованная тема; для писем без темы
 * ключ берётся из inReplyTo/references, иначе из id письма.
 */

const SUBJECT_PREFIX = /^\s*(?:(?:re|fw|fwd|aw|sv|ответ|пересл|пере)\s*(?:\[\d+\])?\s*:\s*)+/i

/** Тема без служебных префиксов ответа/пересылки, приведённая к нижнему регистру. */
export function normalizeMailSubject(subject: string): string {
  let text = subject.trim()
  // Префиксы могут повторяться: «Re: Fwd: Re: …».
  for (let guard = 0; guard < 20 && SUBJECT_PREFIX.test(text); guard += 1) {
    text = text.replace(SUBJECT_PREFIX, "")
  }
  return text.replace(/\s+/g, " ").trim().toLowerCase()
}

export function threadKeyOf(input: {
  id: string
  subject: string
  inReplyTo?: string | null
  references?: readonly string[] | null
}): string {
  const normalized = normalizeMailSubject(input.subject)
  if (normalized) return `subject:${normalized}`
  const root = input.references?.find((value) => Boolean(value)) ?? input.inReplyTo ?? null
  return root ? `ref:${root}` : `id:${input.id}`
}

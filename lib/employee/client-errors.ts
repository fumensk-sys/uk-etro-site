/**
 * Текст ошибки для экранов сотрудника (ревью чата 7, п. 7). Ответ маршрута — { error: сообщение, code,
 * details? }: сообщение показываем как есть, а детали — только те, которых в сообщении ещё нет (у 422
 * «Чтобы завершить, нужно: …» детали повторяют сообщение). Ответ proxy — { error: КОД } без code: его
 * переводим в понятные слова, а не показываем код на плитке фото или в «Подпись не сохранилась: …».
 */

const PROXY_TEXT: Record<string, string> = {
  RATE_LIMITED: "Слишком много действий подряд. Подождите минуту и повторите.",
  UNAUTHORIZED: "Вы вышли из кабинета. Войдите снова и повторите.",
  FEATURE_DISABLED: "Раздел сейчас недоступен. Обновите страницу.",
  ORIGIN_DENIED: "Запрос отклонён. Обновите страницу и повторите.",
}

const TOO_LARGE = "Файл слишком большой."

export function describeError(status: number, data: unknown, fallback: string): string {
  const body = data && typeof data === "object" ? (data as { error?: unknown; code?: unknown; details?: unknown }) : {}
  const error = typeof body.error === "string" ? body.error.trim() : ""
  if (error && body.code === undefined && /^[A-Z][A-Z_]+$/.test(error)) return PROXY_TEXT[error] ?? fallback
  if (status === 429) return PROXY_TEXT.RATE_LIMITED
  if (status === 413) return TOO_LARGE
  if (!error) return status === 401 ? PROXY_TEXT.UNAUTHORIZED : fallback
  const known = error.toLocaleLowerCase("ru")
  const details = (Array.isArray(body.details) ? body.details : [])
    .map((item) => (item && typeof item === "object" ? (item as { message?: unknown }).message : null))
    .filter((message): message is string => typeof message === "string" && message.trim() !== "")
    .filter((message) => !known.includes(message.trim().toLocaleLowerCase("ru")))
  return details.length > 0 ? `${error} ${[...new Set(details)].join(", ")}` : error
}

export async function readErrorResponse(response: Response, fallback: string): Promise<string> {
  const data = await response.json().catch(() => null)
  return describeError(response.status, data, fallback)
}

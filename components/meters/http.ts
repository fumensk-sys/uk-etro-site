/** Запросы экранов приборов учёта: JSON, сессия по cookie, текст ошибки API по-русски. */

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; code: string | null; details?: unknown }

type ErrorBody = { error?: string; code?: string; details?: Array<{ message?: string }> | Record<string, unknown> }

/** Сообщение поля из проверки запроса, если оно по-русски; иначе общий текст ошибки. */
function errorText(body: ErrorBody, fallback: string) {
  const details = Array.isArray(body.details) ? body.details : []
  const field = details[0]?.message
  if (field && /[а-яё]/i.test(field)) return field
  return body.error ?? fallback
}

export async function requestJson<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<ApiResult<T>> {
  let response: Response
  try {
    response = await fetch(url, {
      method: init.method ?? "GET",
      credentials: "include",
      cache: "no-store",
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
  } catch {
    return { ok: false, error: "Нет связи с сервером. Проверьте подключение и повторите.", code: null }
  }
  const body = (await response.json().catch(() => ({}))) as T & ErrorBody
  if (!response.ok) {
    return { ok: false, error: errorText(body, "Не удалось выполнить запрос."), code: body.code ?? null, details: body.details }
  }
  return { ok: true, data: body }
}

/** Фото показания: загрузка до отправки показания, повтор с тем же ключом не создаёт второй файл. */
export async function uploadMeterPhoto(file: File, idempotencyKey: string): Promise<ApiResult<{ file: { id: string; url: string } }>> {
  const form = new FormData()
  form.set("file", file)
  form.set("idempotencyKey", idempotencyKey)
  let response: Response
  try {
    response = await fetch("/api/meters/photos", { method: "POST", credentials: "include", body: form })
  } catch {
    return { ok: false, error: "Нет связи с сервером: фото не загружено.", code: null }
  }
  const body = (await response.json().catch(() => ({}))) as { file?: { id: string; url: string } } & ErrorBody
  if (!response.ok || !body.file) return { ok: false, error: errorText(body, "Не удалось загрузить фото."), code: body.code ?? null }
  return { ok: true, data: { file: body.file } }
}

/** Число из поля ввода: запятая как разделитель допускается, пробелы убираются. */
export function normalizeDecimal(value: string) {
  return value.replace(/\s+/g, "").replace(",", ".")
}

export function formatAmount(value: string | null | undefined) {
  if (value === null || value === undefined || value === "") return "—"
  const number = Number(value)
  return Number.isFinite(number) ? number.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : value
}

/** Цена за единицу: от 2 до 4 знаков после запятой (тарифы хранятся до 4 знаков). */
export function formatPrice(value: string | null | undefined) {
  if (value === null || value === undefined || value === "") return "—"
  const number = Number(value)
  return Number.isFinite(number) ? number.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : value
}

export function formatQuantity(value: string | null | undefined) {
  if (value === null || value === undefined || value === "") return "—"
  const number = Number(value)
  return Number.isFinite(number) ? number.toLocaleString("ru-RU", { maximumFractionDigits: 6 }) : value
}

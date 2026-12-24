/**
 * Единая валидация и базовая антиспам-защита публичных форм сайта
 * (`/properties/[id]`, `/`, `/services`, `/contacts`).
 *
 * Функции чистые (без Node-only импортов), поэтому одинаково работают
 * в клиентских формах, серверных API-маршрутах и unit-тестах.
 */

export const PUBLIC_FORM_HONEYPOT_FIELD = "website"
export const PUBLIC_FORM_STARTED_AT_FIELD = "formStartedAt"
export const PUBLIC_FORM_MIN_FILL_MS = 1_500
const PUBLIC_FORM_FUTURE_SKEW_MS = 60_000
const PUBLIC_FORM_MAX_AGE_MS = 24 * 60 * 60 * 1000

export const PUBLIC_ANTISPAM_ERROR =
  "Не удалось отправить форму. Проверьте заполнение полей и попробуйте ещё раз."

const ALLOWED_PHONE_CHARS = /^[+\d\s().-]+$/
const RU_AREA_FIRST_DIGIT = /^[3489]/
const REPEATED_ALL_10 = /^(\d)\1{9}$/
const REPEATED_LOCAL_7 = /^(\d)\1{6}$/
const REPEATED_PAIR_10 = /^(\d\d)\1{4}$/
const SEQUENTIAL_GARBAGE_10 = new Set([
  "0123456789",
  "1234567890",
  "9876543210",
  "0987654321",
])
const SEQUENTIAL_GARBAGE_7 = new Set([
  "0123456",
  "1234567",
  "2345678",
  "3456789",
  "7654321",
  "8765432",
  "9876543",
])

const STRICT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[a-zа-яё]{2,}$/iu
const LETTER_PATTERN = /\p{L}/gu
const ALNUM_PATTERN = /[\p{L}\p{N}]/gu

export type ValidationOutcome<T = string> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Строгая проверка российского номера телефона (10–11 цифр):
 * принимает 10 цифр или 11 цифр с префиксом 7/8, отсекает мусор вроде
 * `1111111111`, `0000000000`, `+7 (999) 999-99-99`, `+7 (900) 000-00-00`, `1234567890`.
 */
export function validateRussianPhone(raw: string): ValidationOutcome<string> {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, error: "Укажите номер телефона." }
  }
  if (!ALLOWED_PHONE_CHARS.test(trimmed)) {
    return { ok: false, error: "Телефон может содержать только цифры, пробелы, скобки, дефис и знак +." }
  }
  const digits = trimmed.replace(/\D/g, "")
  if (digits.length !== 10 && !(digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8")))) {
    return { ok: false, error: "Укажите корректный российский номер телефона (10–11 цифр)." }
  }
  const national = digits.length === 11 ? digits.slice(1) : digits
  const local = national.slice(3)
  if (
    !RU_AREA_FIRST_DIGIT.test(national) ||
    REPEATED_ALL_10.test(national) ||
    REPEATED_LOCAL_7.test(local) ||
    REPEATED_PAIR_10.test(national) ||
    SEQUENTIAL_GARBAGE_10.has(national) ||
    SEQUENTIAL_GARBAGE_7.has(local)
  ) {
    return { ok: false, error: "Укажите реальный российский номер телефона." }
  }
  const formatted = `+7 (${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6, 8)}-${national.slice(8, 10)}`
  return { ok: true, value: formatted }
}

/**
 * Строгая проверка электронной почты: требуется корректный домен с точкой и зоной ≥ 2 символов.
 */
export function validatePublicEmail(raw: string): ValidationOutcome<string> {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) {
    return { ok: false, error: "Укажите адрес электронной почты." }
  }
  if (trimmed.length > 254 || !STRICT_EMAIL_PATTERN.test(trimmed)) {
    return { ok: false, error: "Укажите корректный адрес электронной почты (например, ivan@company.ru)." }
  }
  const parts = trimmed.split("@")
  if (parts.length !== 2) {
    return { ok: false, error: "Укажите корректный адрес электронной почты." }
  }
  const [local, domain] = parts
  if (
    !local ||
    local.length > 64 ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    !domain ||
    domain.length > 253 ||
    domain.startsWith(".") ||
    domain.endsWith(".") ||
    domain.includes("..") ||
    domain.split(".").some((label) => !label || label.startsWith("-") || label.endsWith("-"))
  ) {
    return { ok: false, error: "Укажите корректный адрес электронной почты (например, ivan@company.ru)." }
  }
  return { ok: true, value: trimmed }
}

/**
 * Проверка осмысленного текста (имя, тема, описание задачи, сообщение):
 * отсекает пустые строки, набор знаков препинания/цифр без букв и повтор одного символа.
 */
export function validateMeaningfulText(
  raw: string,
  options: {
    minLength: number
    maxLength?: number
    minLetters?: number
    tooShortMessage: string
    nonsenseMessage?: string
  },
): ValidationOutcome<string> {
  const cleaned = raw.replace(/\s+/g, " ").trim()
  if (cleaned.length < options.minLength) {
    return { ok: false, error: options.tooShortMessage }
  }
  if (options.maxLength && cleaned.length > options.maxLength) {
    return { ok: false, error: `Текст не должен превышать ${options.maxLength} символов.` }
  }
  const letters = cleaned.match(LETTER_PATTERN) ?? []
  const minLetters = options.minLetters ?? Math.min(3, options.minLength)
  if (letters.length < minLetters) {
    return { ok: false, error: options.nonsenseMessage ?? options.tooShortMessage }
  }
  const alnum = cleaned.toLowerCase().match(ALNUM_PATTERN) ?? []
  const distinctCount = new Set(alnum).size
  const minDistinct = options.minLength >= 6 ? 3 : 2
  if (distinctCount < minDistinct) {
    return { ok: false, error: options.nonsenseMessage ?? options.tooShortMessage }
  }
  return { ok: true, value: raw.trim() }
}

export type AntispamCheckResult =
  | { ok: true }
  | { ok: false; reason: "honeypot" | "too-fast" | "expired" | "invalid-timestamp" }

/**
 * Проверка скрытого honeypot-поля и минимального времени заполнения формы.
 * Нарушение не раскрывается пользователю в тексте ответа — используется нейтральное сообщение.
 */
export function checkPublicAntispam(input: {
  website?: unknown
  formStartedAt?: unknown
  nowMs?: number
  minFillMs?: number
}): AntispamCheckResult {
  if (typeof input.website === "string" && input.website.trim() !== "") {
    return { ok: false, reason: "honeypot" }
  }
  const rawStarted = input.formStartedAt
  if (rawStarted === undefined || rawStarted === null || rawStarted === "") {
    return { ok: true }
  }
  const startedAt = typeof rawStarted === "number" ? rawStarted : Number(rawStarted)
  if (!Number.isFinite(startedAt)) {
    return { ok: false, reason: "invalid-timestamp" }
  }
  const nowMs = input.nowMs ?? Date.now()
  const elapsed = nowMs - startedAt
  if (elapsed < -PUBLIC_FORM_FUTURE_SKEW_MS) {
    return { ok: false, reason: "invalid-timestamp" }
  }
  if (elapsed < (input.minFillMs ?? PUBLIC_FORM_MIN_FILL_MS)) {
    return { ok: false, reason: "too-fast" }
  }
  if (elapsed > PUBLIC_FORM_MAX_AGE_MS) {
    return { ok: false, reason: "expired" }
  }
  return { ok: true }
}

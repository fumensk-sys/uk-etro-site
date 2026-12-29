// Структурный лог в stdout одной строкой JSON (контракт платформы, раздел 10).
// Персональные данные и секреты маскируются: e-mail, телефон, ФИО, токены, пароли.
// console.log в новом коде не используем.

type Level = "info" | "warn" | "error"
type Fields = Record<string, unknown>

const SECRET_KEY = /pass(word)?|token|secret|cookie|authorization|hash|session|vapid_private/i
const PERSONAL_KEY =
  /^(e?mail|phone|firstName|lastName|fullName|name|fio|acceptedByName|to|fromAddress|normalizedEmail|signerName|inn|.*Address)$/i
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const PHONE = /\+?\d[\d\s()-]{8,}\d/g

function maskString(value: string): string {
  return value.replace(EMAIL, "[email]").replace(PHONE, "[phone]")
}

function maskValue(value: unknown, depth: number): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: maskString(value.message) }
  }
  if (typeof value === "string") {
    return maskString(value)
  }
  if (Array.isArray(value)) {
    return depth < 4 ? value.map((item) => maskValue(item, depth + 1)) : value
  }
  if (value && typeof value === "object" && depth < 4) {
    return maskLogFields(value as Fields, depth + 1)
  }
  return value
}

export function maskLogFields(fields: Fields, depth = 0): Fields {
  const result: Fields = {}
  for (const [key, value] of Object.entries(fields)) {
    if (SECRET_KEY.test(key)) {
      result[key] = "[secret]"
    } else if (PERSONAL_KEY.test(key)) {
      result[key] = "[personal]"
    } else {
      result[key] = maskValue(value, depth)
    }
  }
  return result
}

export type Logger = {
  info(message: string, fields?: Fields): void
  warn(message: string, fields?: Fields): void
  error(message: string, fields?: Fields): void
  child(fields: Fields): Logger
}

export function createLogger(
  base: Fields = {},
  write: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
  clock: () => Date = () => new Date(),
): Logger {
  function log(level: Level, message: string, fields: Fields = {}) {
    const record = {
      time: clock().toISOString(),
      level,
      msg: maskString(message),
      ...maskLogFields({ ...base, ...fields }),
    }
    write(JSON.stringify(record))
  }
  return {
    info: (message, fields) => log("info", message, fields),
    warn: (message, fields) => log("warn", message, fields),
    error: (message, fields) => log("error", message, fields),
    child: (fields) => createLogger({ ...base, ...fields }, write, clock),
  }
}

export const logger = createLogger()

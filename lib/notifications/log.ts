/**
 * Структурированный журнал модуля уведомлений: одна JSON-строка на событие,
 * только идентификаторы, типы, коды и счётчики — без адресов, имён и текстов.
 * После PR платформы заменяется на `lib/logger.ts` без изменения вызовов.
 */
type Fields = Record<string, string | number | boolean | null | undefined>

function write(level: "info" | "warn" | "error", message: string, fields: Fields = {}) {
  const line = JSON.stringify({ level, module: "notifications", msg: message, ...fields })
  if (level === "error") console.error(line)
  else if (level === "warn") console.warn(line)
  else console.info(line)
}

export type NotificationLogger = {
  info: (message: string, fields?: Fields) => void
  warn: (message: string, fields?: Fields) => void
  error: (message: string, fields?: Fields) => void
}

export const notificationsLog: NotificationLogger = {
  info: (message, fields) => write("info", message, fields),
  warn: (message, fields) => write("warn", message, fields),
  error: (message, fields) => write("error", message, fields),
}

export const silentLog: NotificationLogger = { info() {}, warn() {}, error() {} }

/** Код ошибки без текста исключения: в тексте Prisma и SMTP бывают адреса и данные. */
export function errorCode(error: unknown): string {
  if (error && typeof error === "object") {
    const record = error as { code?: unknown; name?: unknown }
    if (typeof record.code === "string" && record.code) return record.code.slice(0, 60)
    if (typeof record.name === "string" && record.name) return record.name.slice(0, 60)
  }
  return "UNKNOWN"
}

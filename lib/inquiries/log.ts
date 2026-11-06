/**
 * Журнал модуля обращений: одна JSON-строка на событие, без персональных данных
 * (в поля передаются только идентификаторы, коды и причины).
 *
 * Временная замена lib/logger.ts платформы: после PR «Фундамент» заменяется на
 * logger.child({ module: "inquiries" }) без изменения вызовов.
 */

type Fields = Record<string, unknown>

function write(level: "info" | "warn" | "error", module: string, message: string, fields: Fields = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), level, module, msg: message, ...fields })
  if (level === "error") console.error(line)
  else if (level === "warn") console.warn(line)
  else console.info(line)
}

export function moduleLog(module: string) {
  return {
    info: (message: string, fields?: Fields) => write("info", module, message, fields),
    warn: (message: string, fields?: Fields) => write("warn", module, message, fields),
    error: (message: string, fields?: Fields) => write("error", module, message, fields),
  }
}

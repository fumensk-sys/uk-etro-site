// Журнал службы: JSON-строки в stdout (journald). Без содержимого писем, адресов и секретов:
// только коды, ключи элементов и счётчики.
export type Logger = (level: "info" | "warn" | "error", event: string, fields?: Record<string, string | number | boolean | null>) => void

export const jsonLogger: Logger = (level, event, fields = {}) => {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })}\n`)
}

export const silentLogger: Logger = () => undefined

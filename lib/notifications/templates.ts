/**
 * Шаблоны текстов уведомлений (ТЗ 3.3.2: текст настраивается для события).
 *
 * Синтаксис намеренно минимальный, чтобы администратор не мог сломать
 * разметку письма или выполнить код:
 *   {{name}}                 — значение переменной (пустая строка, если нет);
 *   {{#name}}…{{/name}}      — фрагмент выводится, только если значение непустое.
 * Вложенные блоки не поддерживаются. HTML экранируется при сборке письма.
 */

export type TemplateVariables = Record<string, string | number | null | undefined>

const SECTION = /\{\{#([a-zA-Z][\w]*)\}\}([\s\S]*?)\{\{\/\1\}\}/g
const VARIABLE = /\{\{\s*([a-zA-Z][\w]*)\s*\}\}/g

export const TITLE_MAX_LENGTH = 200
export const BODY_MAX_LENGTH = 2000

function valueOf(variables: TemplateVariables, name: string): string {
  const value = variables[name]
  if (value === null || value === undefined) return ""
  return String(value)
}

/** Подставляет переменные; лишние пробелы схлопываются, длина ограничивается. */
export function renderTemplate(template: string, variables: TemplateVariables, maxLength: number): string {
  const withSections = template.replace(SECTION, (_match, name: string, inner: string) =>
    valueOf(variables, name).trim() ? inner : "",
  )
  const rendered = withSections
    .replace(VARIABLE, (_match, name: string) => valueOf(variables, name))
    .replace(/[ \t]+/g, " ")
    .replace(/ +([.,:;!?»)])/g, "$1")
    .trim()
  if (rendered.length <= maxLength) return rendered
  return `${rendered.slice(0, maxLength - 1).trimEnd()}…`
}

/** Имена переменных, которые использует шаблон (для проверки в админке правил). */
export function templateVariables(template: string): string[] {
  const names = new Set<string>()
  for (const match of template.matchAll(SECTION)) names.add(match[1])
  for (const match of template.matchAll(VARIABLE)) names.add(match[1])
  return [...names]
}

/** Блоки должны быть закрыты, переменные — из списка события. */
export function validateTemplate(template: string, allowed: readonly string[]): string | null {
  const opened = [...template.matchAll(/\{\{#([a-zA-Z][\w]*)\}\}/g)].map((m) => m[1])
  const closed = [...template.matchAll(/\{\{\/([a-zA-Z][\w]*)\}\}/g)].map((m) => m[1])
  if (opened.length !== closed.length || opened.some((name, index) => closed[index] !== name)) {
    return "Блок {{#…}} не закрыт или закрыт не тем именем."
  }
  const unknown = templateVariables(template).filter((name) => !allowed.includes(name))
  if (unknown.length > 0) {
    return `Неизвестные переменные: ${unknown.join(", ")}.`
  }
  return null
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

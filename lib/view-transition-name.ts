/**
 * Приводит идентификатор к валидному CSS <custom-ident> для view-transition-name.
 * Чистый модуль без "use client" — безопасно вызывается и в Server, и в Client Components.
 */
export function toViewTransitionName(prefix: string, id: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "-")
  return `${prefix}-${safeId}`
}

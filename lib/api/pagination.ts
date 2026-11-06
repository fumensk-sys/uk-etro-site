// Пагинация списков (контракт платформы, раздел 3): ?page=1&pageSize=20, максимум 100.

export const DEFAULT_PAGE_SIZE = 20
export const MAX_PAGE_SIZE = 100
// Дальше этой страницы список не листается: skip остаётся в пределах int32, и огромный page
// (1e19) не роняет запрос Prisma в 500. Страница за концом списка приходит пустой.
export const MAX_PAGE = 1_000_000

export type Pagination = { page: number; pageSize: number; skip: number; take: number }

// Не целое и меньше 1 → значение по умолчанию, больше предела → предел.
function positiveInt(raw: string | null, fallback: number, max: number): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) return fallback
  return Math.min(value, max)
}

export function parsePagination(request: Request): Pagination {
  const params = new URL(request.url).searchParams
  const page = positiveInt(params.get("page"), 1, MAX_PAGE)
  const pageSize = positiveInt(params.get("pageSize"), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize }
}

export function pageResult<T>(items: T[], total: number, pagination: Pagination) {
  return { items, total, page: pagination.page, pageSize: pagination.pageSize }
}

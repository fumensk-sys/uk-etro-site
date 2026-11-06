// Пагинация списков (контракт платформы, раздел 3): ?page=1&pageSize=20, максимум 100.

export const DEFAULT_PAGE_SIZE = 20
export const MAX_PAGE_SIZE = 100

export type Pagination = { page: number; pageSize: number; skip: number; take: number }

function positiveInt(raw: string | null, fallback: number): number {
  const value = Number(raw)
  return Number.isInteger(value) && value > 0 ? value : fallback
}

export function parsePagination(request: Request): Pagination {
  const params = new URL(request.url).searchParams
  const page = positiveInt(params.get("page"), 1)
  const pageSize = Math.min(positiveInt(params.get("pageSize"), DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE)
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize }
}

export function pageResult<T>(items: T[], total: number, pagination: Pagination) {
  return { items, total, page: pagination.page, pageSize: pagination.pageSize }
}

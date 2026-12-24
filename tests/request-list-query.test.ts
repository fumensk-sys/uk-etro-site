import assert from "node:assert/strict"
import test from "node:test"
import {
  MAX_SEARCH_LENGTH,
  parseRequestListRequest,
  requestListOrderBy,
  requestListWhere,
  type RequestListFilters,
} from "../lib/requests/request-list-query"

// GET /api/requests: без параметров — прежний полный ответ, с любым параметром страницы,
// поиска или фильтра — страница { items, total, page, pageSize } (контракт платформы, раздел 3).

const parse = (query: string) => parseRequestListRequest(new Request(`http://127.0.0.1:3000/api/requests${query}`))

const EMPTY: RequestListFilters = {
  q: "",
  statuses: [],
  priority: null,
  category: null,
  premiseId: null,
  authorId: null,
  assignedToId: null,
  departmentId: null,
}

test("без параметров страницы, поиска и фильтров — полный список, как раньше", () => {
  assert.deepEqual(parse(""), { kind: "all" })
  assert.deepEqual(parse("?foo=1&_rsc=abc"), { kind: "all" })
})

test("любой параметр включает страницу: по умолчанию 20, не больше 100", () => {
  assert.deepEqual(parse("?page=2"), {
    kind: "page",
    filters: EMPTY,
    pagination: { page: 2, pageSize: 20, skip: 20, take: 20 },
  })
  const capped = parse("?pageSize=1000")
  assert.equal(capped.kind, "page")
  if (capped.kind === "page") assert.deepEqual(capped.pagination, { page: 1, pageSize: 100, skip: 0, take: 100 })
  const onlyFilter = parse("?status=new")
  assert.equal(onlyFilter.kind, "page")
  if (onlyFilter.kind === "page") assert.deepEqual(onlyFilter.pagination, { page: 1, pageSize: 20, skip: 0, take: 20 })
})

test("статусы через запятую и приоритет — без учёта регистра, повторы убираются", () => {
  const parsed = parse("?status=new,IN_PROGRESS,New,&priority=high")
  assert.equal(parsed.kind, "page")
  if (parsed.kind !== "page") return
  assert.deepEqual(parsed.filters.statuses, ["NEW", "IN_PROGRESS"])
  assert.equal(parsed.filters.priority, "HIGH")
})

test("неизвестный статус, приоритет или слишком длинный id — 400 с понятной ошибкой", () => {
  const status = parse("?status=new,bogus")
  assert.equal(status.kind, "invalid")
  if (status.kind === "invalid") assert.match(status.error, /Недопустимый статус. Допустимы: NEW, /)
  const priority = parse("?priority=urgent")
  assert.equal(priority.kind, "invalid")
  if (priority.kind === "invalid") assert.match(priority.error, /Недопустимый приоритет/)
  assert.equal(parse(`?authorId=${"x".repeat(65)}`).kind, "invalid")
})

test("поиск обрезается до 100 символов и пробелов по краям", () => {
  const parsed = parse(`?q=${encodeURIComponent(`  ${"к".repeat(150)}  `)}`)
  assert.equal(parsed.kind, "page")
  if (parsed.kind === "page") assert.equal(parsed.filters.q, "к".repeat(MAX_SEARCH_LENGTH))
})

test("условие: фильтры через AND, каждое слово поиска — своё OR по полям, не больше 5 слов", () => {
  assert.deepEqual(requestListWhere(EMPTY), {})
  const where = requestListWhere({
    q: "  Течёт   кран  1 2 3 4 5 ",
    statuses: ["NEW", "ASSIGNED"],
    priority: "HIGH",
    category: "plumbing",
    premiseId: "prm-1",
    authorId: "usr-1",
    assignedToId: "usr-2",
    departmentId: "dep-1",
  })
  const conditions = (where as { AND: Array<Record<string, unknown>> }).AND
  assert.deepEqual(conditions.slice(0, 7), [
    { status: { in: ["NEW", "ASSIGNED"] } },
    { priority: "HIGH" },
    { type: "plumbing" },
    { premiseId: "prm-1" },
    { authorId: "usr-1" },
    { assignedToId: "usr-2" },
    { departmentId: "dep-1" },
  ])
  const terms = conditions.slice(7) as Array<{ OR: Array<Record<string, unknown>> }>
  assert.equal(terms.length, 5, "не больше 5 слов поиска")
  assert.deepEqual(terms[0].OR[0], { id: "Течёт" })
  assert.deepEqual(terms[0].OR[1], { subject: { contains: "Течёт", mode: "insensitive" } })
  assert.deepEqual(terms[1].OR[1], { subject: { contains: "кран", mode: "insensitive" } })
  const fields = JSON.stringify(terms[0])
  for (const field of ["description", "externalAddress", "firstName", "lastName", "email", "companyName", "number", "title", "name"]) {
    assert.match(fields, new RegExp(`"${field}"`), field)
  }
})

test("порядок страниц устойчив: новые сверху, при равном времени — по id", () => {
  assert.deepEqual(requestListOrderBy, [{ createdAt: "desc" }, { id: "asc" }])
})

test("фильтр assignedToId=unassigned и departmentId поддерживаются в постраничном API", () => {
  const parsed = parse("?assignedToId=unassigned&departmentId=dep-maint")
  assert.equal(parsed.kind, "page")
  if (parsed.kind !== "page") return
  assert.equal(parsed.filters.assignedToId, "unassigned")
  assert.equal(parsed.filters.departmentId, "dep-maint")
  assert.deepEqual(requestListWhere(parsed.filters), {
    AND: [{ assignedToId: null }, { departmentId: "dep-maint" }],
  })
})

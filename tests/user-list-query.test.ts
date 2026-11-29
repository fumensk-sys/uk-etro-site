import assert from "node:assert/strict"
import test from "node:test"
import { MAX_SEARCH_LENGTH, parseUserListRequest, userListWhere } from "../lib/users/user-list-query"

function parse(query: string) {
  return parseUserListRequest(new Request(`https://uketro.ru/api/users${query}`))
}

test("no list parameters keep the full list; any of them turns paging on with active users by default", () => {
  assert.deepEqual(parse(""), { kind: "all" })
  assert.deepEqual(parse("?foo=1"), { kind: "all" })
  const paged = parse("?page=3")
  assert.equal(paged.kind, "page")
  if (paged.kind !== "page") return
  assert.deepEqual(paged.filters, { q: "", role: null, status: "active" })
  assert.deepEqual(paged.pagination, { page: 3, pageSize: 20, skip: 40, take: 20 })
  assert.deepEqual(userListWhere(paged.filters), { AND: [{ isActive: true }] })
})

test("status and role filters", () => {
  assert.deepEqual(userListWhere({ q: "", role: null, status: "all" }), {})
  assert.deepEqual(userListWhere({ q: "", role: "DEPT_HEAD", status: "inactive" }), {
    AND: [{ isActive: false }, { role: "DEPT_HEAD" }],
  })
  assert.deepEqual(parse("?status=&role="), {
    kind: "page",
    filters: { q: "", role: null, status: "active" },
    pagination: { page: 1, pageSize: 20, skip: 0, take: 20 },
  })
  assert.equal(parse("?role=LEAD").kind, "invalid")
  assert.equal(parse("?status=ACTIVE").kind, "invalid")
})

test("every search word has to match one of the user fields, case-insensitively", () => {
  const where = userListWhere({ q: "  Иван   7701 ", role: null, status: "all" })
  const fields = ["firstName", "lastName", "email", "phone", "companyName", "inn"]
  assert.deepEqual(where, {
    AND: ["Иван", "7701"].map((term) => ({
      OR: fields.map((field) => ({ [field]: { contains: term, mode: "insensitive" } })),
    })),
  })
})

test("long searches are cut: at most five words and the length limit", () => {
  const many = userListWhere({ q: "a b c d e f g", role: null, status: "all" }) as { AND: unknown[] }
  assert.equal(many.AND.length, 5)
  const long = parse(`?q=${"я".repeat(MAX_SEARCH_LENGTH + 50)}`)
  assert.equal(long.kind === "page" && long.filters.q.length, MAX_SEARCH_LENGTH)
})

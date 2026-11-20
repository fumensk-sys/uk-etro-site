import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import { parsePagination } from "../../lib/api/pagination"
import { userListOrderBy, userListWhere, type UserListFilters } from "../../lib/users/user-list-query"

// Поиск и страницы списка пользователей на настоящем PostgreSQL: кириллица без учёта
// регистра, фильтры статуса и роли, порядок страниц.
const prisma = new PrismaClient()
const tag = `itest${Date.now()}`
const ids: string[] = []

async function list(filters: Partial<UserListFilters>, skip?: number, take?: number) {
  const rows = await prisma.user.findMany({
    where: userListWhere({ q: tag, role: null, status: "active", ...filters, ...(filters.q ? { q: `${tag} ${filters.q}` } : {}) }),
    orderBy: userListOrderBy,
    skip,
    take,
    select: { lastName: true },
  })
  return rows.map((row) => row.lastName)
}

before(async () => {
  const rows = [
    { firstName: "Иван", lastName: "Петров", role: "TENANT", companyName: "ООО «Ромашка»", inn: "7701234567", isActive: true },
    { firstName: "Ирина", lastName: "Сидорова", role: "EMPLOYEE", companyName: "", inn: "", isActive: true },
    { firstName: "Пётр", lastName: "Иванов", role: "TENANT", companyName: "ИП Иванов", inn: "", isActive: false },
  ] as const
  for (const [index, row] of rows.entries()) {
    const user = await prisma.user.create({
      data: {
        ...row,
        email: `${tag}-${index}@itest.local`,
        password: "x",
        phone: `+7000000000${index}`,
        createdAt: new Date(Date.UTC(2026, 10, 3, 10, index)),
      },
    })
    ids.push(user.id)
  }
})

after(async () => {
  await prisma.user.deleteMany({ where: { id: { in: ids } } })
  await prisma.$disconnect()
})

test("search ignores case in Cyrillic and needs every word to match", async () => {
  assert.deepEqual(await list({ q: "ИВАН" }), ["Петров"])
  assert.deepEqual(await list({ q: "иван", status: "all" }), ["Иванов", "Петров"])
  assert.deepEqual(await list({ q: "ромашка 7701" }), ["Петров"])
  assert.deepEqual(await list({ q: "ромашка сидорова" }), [])
})

test("status and role filters", async () => {
  assert.deepEqual(await list({}), ["Сидорова", "Петров"])
  assert.deepEqual(await list({ status: "inactive" }), ["Иванов"])
  assert.deepEqual(await list({ status: "all", role: "TENANT" }), ["Иванов", "Петров"])
  assert.deepEqual(await list({ role: "EMPLOYEE" }), ["Сидорова"])
})

test("pages go newest first without gaps or repeats", async () => {
  assert.deepEqual(await list({ status: "all" }, 0, 2), ["Иванов", "Сидорова"])
  assert.deepEqual(await list({ status: "all" }, 2, 2), ["Петров"])
  assert.equal(await prisma.user.count({ where: userListWhere({ q: tag, role: null, status: "all" }) }), 3)
})

test("the farthest page is empty, not a Prisma error", async () => {
  // page=1e19 давал skip вне int64: PrismaClientValidationError и 500 на всех списках.
  const far = parsePagination(new Request("http://x/api/users?page=1e19&pageSize=100"))
  assert.deepEqual(await list({ status: "all" }, far.skip, far.take), [])
})

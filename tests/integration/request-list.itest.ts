import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"

// GET /api/requests по страницам на PostgreSQL с настоящими сессиями: без параметров — прежний
// полный ответ; со страницей, поиском или фильтрами — { items, total, page, pageSize }; права
// пользователя действуют всегда. Другие тесты пишут в ту же базу параллельно, поэтому
// администратор смотрит только своё помещение (premiseId).

process.env.UKETRO_FEATURE_HELPDESK = "true"

const prisma = new PrismaClient()
const tag = `list-${Date.now()}`
const ids: Record<string, string> = {}
const cookies: Record<string, string> = {}
const ORIGIN = "http://127.0.0.1:3000"
const USERS = ["admin", "tenant", "stranger"] as const

type Page = { items: Array<{ id: string; subject: string; status: string; priority: string }>; total: number; page: number; pageSize: number }
type Handler = (request: Request) => Promise<Response>
let list: Handler

async function get(who: string, query: string) {
  const headers = new Headers({ cookie: cookies[who] })
  const response = await list(new Request(`${ORIGIN}/api/requests${query}`, { headers }))
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

async function page(who: string, query: string) {
  const { status, body } = await get(who, query)
  assert.equal(status, 200, JSON.stringify(body))
  assert.deepEqual(Object.keys(body).sort(), ["items", "page", "pageSize", "total"])
  return body as unknown as Page
}

// Пять заявок арендатора с разницей в минуту: порядок «новые сверху» известен заранее.
const SUBJECTS = [
  `Течёт кран в санузле ${tag}`,
  `Не горит свет в коридоре ${tag}`,
  `Сломан замок входной двери ${tag}`,
  `Шумит вентиляция ${tag}`,
  `Кран на кухне капает ${tag}`,
] as const

before(async () => {
  const { createUserSession } = await import("../../lib/auth/session-service")
  const roles = { admin: "ADMIN", tenant: "TENANT", stranger: "TENANT" } as const
  for (const key of USERS) {
    const row = await prisma.user.create({
      data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Тест", phone: "+70000000000", role: roles[key] },
    })
    ids[key] = row.id
    const session = await createUserSession({ userId: row.id, role: roles[key], sessionVersion: 1, ipAddress: null, userAgent: null })
    cookies[key] = `uketro_session=${session.cookieValue}`
  }
  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "Новосибирск, Красный проспект, 1", totalArea: 1, floors: 1 } })).id
  ids.premise = (
    await prisma.premise.create({
      data: { buildingId: ids.building, number: "7", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant },
    })
  ).id
  const base = Date.now() - 60 * 60 * 1000
  for (const [index, subject] of SUBJECTS.entries()) {
    const row = await prisma.request.create({
      data: {
        premiseId: ids.premise,
        authorId: ids.tenant,
        type: index === 1 ? "electrical" : "plumbing",
        priority: index === 2 ? "HIGH" : "MEDIUM",
        subject,
        description: "Проверка списка заявок.",
        status: index === 3 ? "CANCELLED" : "NEW",
        slaDeadline: new Date(base + 48 * 60 * 60 * 1000),
        createdAt: new Date(base + index * 60 * 1000),
      },
    })
    ids[`request${index}`] = row.id
  }
  list = (await import("../../app/api/requests/route")).GET as unknown as Handler
})

after(async () => {
  const userIds = USERS.map((key) => ids[key])
  await prisma.request.deleteMany({ where: { premiseId: ids.premise } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.securityAuditEvent.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.$disconnect()
})

test("без параметров — прежний ответ { requests } со всеми видимыми заявками", async () => {
  const { status, body } = await get("tenant", "")
  assert.equal(status, 200)
  assert.deepEqual(Object.keys(body), ["requests"])
  const subjects = (body.requests as Array<{ subject: string }>).map((request) => request.subject)
  assert.deepEqual(subjects, [...SUBJECTS].reverse(), "все пять, новые сверху")
})

test("страницы арендатора: по 2, без повторов и пропусков, новые сверху", async () => {
  const first = await page("tenant", "?page=1&pageSize=2")
  assert.equal(first.total, 5)
  assert.equal(first.page, 1)
  assert.equal(first.pageSize, 2)
  const second = await page("tenant", "?page=2&pageSize=2")
  const third = await page("tenant", "?page=3&pageSize=2")
  assert.deepEqual([first.items.length, second.items.length, third.items.length], [2, 2, 1])
  const subjects = [...first.items, ...second.items, ...third.items].map((item) => item.subject)
  assert.deepEqual(subjects, [...SUBJECTS].reverse())
  assert.equal((await page("tenant", "?page=4&pageSize=2")).items.length, 0)
  assert.equal((await page("tenant", "?pageSize=1000")).pageSize, 100)
})

test("поиск по кириллице без учёта регистра, каждое слово должно найтись", async () => {
  const cranes = await page("admin", `?premiseId=${ids.premise}&q=${encodeURIComponent("КРАН")}`)
  assert.deepEqual(cranes.items.map((item) => item.subject).sort(), [SUBJECTS[0], SUBJECTS[4]].sort())
  const both = await page("admin", `?premiseId=${ids.premise}&q=${encodeURIComponent("кран кухне")}`)
  assert.deepEqual(both.items.map((item) => item.subject), [SUBJECTS[4]])
  const byAuthor = await page("admin", `?premiseId=${ids.premise}&q=${encodeURIComponent(`tenant-${tag}`)}`)
  assert.equal(byAuthor.total, 5, "поиск по email автора")
  const byId = await page("admin", `?q=${ids.request2}`)
  assert.deepEqual(byId.items.map((item) => item.id), [ids.request2], "номер заявки — точное совпадение")
})

test("фильтры: статус, приоритет, категория", async () => {
  const cancelled = await page("admin", `?premiseId=${ids.premise}&status=cancelled`)
  assert.deepEqual(cancelled.items.map((item) => [item.subject, item.status]), [[SUBJECTS[3], "cancelled"]])
  const open = await page("admin", `?premiseId=${ids.premise}&status=NEW,ASSIGNED`)
  assert.equal(open.total, 4)
  const high = await page("admin", `?premiseId=${ids.premise}&priority=high`)
  assert.deepEqual(high.items.map((item) => item.priority), ["high"])
  const electrical = await page("admin", `?premiseId=${ids.premise}&category=electrical`)
  assert.deepEqual(electrical.items.map((item) => item.subject), [SUBJECTS[1]])
  assert.equal((await page("admin", `?authorId=${ids.tenant}&premiseId=${ids.premise}`)).total, 5)
})

test("права: чужой арендатор не видит заявок ни в полном списке, ни по фильтрам", async () => {
  const all = await get("stranger", "")
  assert.equal((all.body.requests as unknown[]).length, 0)
  assert.equal((await page("stranger", `?premiseId=${ids.premise}`)).total, 0)
  assert.equal((await page("stranger", `?q=${encodeURIComponent(tag)}`)).total, 0)
  assert.equal((await page("stranger", `?authorId=${ids.tenant}`)).total, 0)
})

test("неверные параметры — 400 с текстом ошибки; без сессии — 401", async () => {
  const bad = await get("admin", "?status=bogus")
  assert.equal(bad.status, 400)
  assert.match(String(bad.body.error), /Недопустимый статус/)
  assert.equal((await get("admin", "?priority=urgent")).status, 400)
  const anonymous = await list(new Request(`${ORIGIN}/api/requests?page=1`))
  assert.equal(anonymous.status, 401)
})

import assert from "node:assert/strict"
import test from "node:test"
import { NextRequest } from "next/server"
import { canSeeRequest, loadRequestScope, requestWhereForScope, type RequestScope } from "../lib/access/requests"
import { createPaidWorkHandlers, type PaidWorkDeps, type PaidWorkRow } from "../lib/paid-works/route"
import { paidWorkVisibleWhere, requestIdMatch } from "../lib/paid-works/production"
import { createProxy } from "../proxy"
import { apiErrorText } from "../lib/api-error-text"
import { canAssignTo, listAssignableUsers } from "../lib/requests/assignees"
import { categoriesForKinds, departmentKindForCategory, resolveRequestDepartment } from "../lib/requests/department-routing"
import { parseRequestShortCode } from "../lib/requests/short-code"
import { canUseLeadDesk } from "../lib/role-policy"
import { canRenderStage1Surface, getStage1Surface } from "../lib/stage1-surface"
import { floorLabel, formatArea } from "../lib/format-ru"
import { auditActionLabel, formatAuditValue } from "../lib/audit/labels-ru"

// Исправления по отчёту живого QA-аудита (этап 2): А1–А4, А12, В1–В2.

const head = { id: "head-1", role: "DEPT_HEAD", departmentId: "d-maint" }
const scope = (over: Partial<RequestScope> = {}): RequestScope => ({
  managedDepartmentIds: ["d-maint"],
  narrowEmployees: true,
  managedKinds: ["MAINTENANCE"],
  ...over,
})
const visible = (over: Record<string, unknown> = {}) => ({
  authorId: "tenant-1",
  assignedToId: null,
  departmentId: null,
  isPlanned: false,
  ...over,
})

// ---------- А1: руководитель подразделения видит заявки и исполнителей ----------

test("А1: руководитель видит заявки подразделения, свои задачи, сотрудников подразделения и заявки своей категории", () => {
  const where = requestWhereForScope(head, scope())
  assert.deepEqual(where.OR, [
    { assignedToId: "head-1" },
    { departmentId: { in: ["d-maint"] } },
    { authorId: "head-1" },
    { assignedTo: { is: { departmentId: { in: ["d-maint"] } } } },
    { departmentId: null, type: { in: categoriesForKinds(["MAINTENANCE"]) } },
  ])

  assert.equal(canSeeRequest(head, visible({ departmentId: "d-maint" }), scope()), true, "заявка подразделения")
  assert.equal(canSeeRequest(head, visible({ authorId: "head-1", departmentId: "d-other" }), scope()), true, "задача, созданная им")
  assert.equal(canSeeRequest(head, visible({ assignedToId: "m1", assignedTo: { departmentId: "d-maint" } }), scope()), true, "исполнитель из подразделения")
  assert.equal(canSeeRequest(head, visible({ type: "PLUMBING" }), scope()), true, "заявка без подразделения, но его категории")
  assert.equal(canSeeRequest(head, visible({ type: "CLEANING" }), scope()), false, "чужая категория")
  assert.equal(canSeeRequest(head, visible({ departmentId: "d-other" }), scope()), false, "чужое подразделение")
})

test("А1: заявки без подразделения не видны руководителю, у которого нет подразделения", () => {
  const lonely = requestWhereForScope(head, scope({ managedDepartmentIds: [], managedKinds: undefined }))
  assert.deepEqual(lonely.OR, [{ assignedToId: "head-1" }, { authorId: "head-1" }])
})

test("А1: типы управляемых подразделений читаются только для руководителя", async () => {
  const calls: string[][] = []
  const deps = {
    managedDepartmentIds: async () => ["d1"],
    managedDepartmentKinds: async (ids: string[]) => {
      calls.push(ids)
      return ["CLEANING" as const]
    },
    env: {},
  }
  const loaded = await loadRequestScope(head, deps)
  assert.deepEqual(loaded.managedKinds, ["CLEANING"])
  assert.equal((await loadRequestScope({ id: "e", role: "EMPLOYEE", departmentId: null }, deps)).managedKinds, undefined)
  assert.deepEqual(calls, [["d1"]])
})

test("А1: подразделение заявки выводится из категории, а у задачи руководителя — это его подразделение", async () => {
  assert.equal(departmentKindForCategory("PLUMBING"), "MAINTENANCE")
  assert.equal(departmentKindForCategory("cleaning"), "CLEANING")
  assert.equal(departmentKindForCategory("SECURITY"), "SECURITY")
  assert.equal(departmentKindForCategory("DOCUMENTS"), "CONTRACTS")
  assert.equal(departmentKindForCategory("что-то новое"), "MAINTENANCE")

  const db = {
    department: {
      findMany: async (args: { where: { kind?: string } }) =>
        args.where.kind === "CLEANING"
          ? [{ id: "d-clean-nohead", headId: null }, { id: "d-clean", headId: "h2" }]
          : [{ id: "d-maint", headId: "h1" }],
      findFirst: async () => null,
    },
    user: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "m1" ? { departmentId: "d-m1" } : null) },
  }
  const tenant = { id: "t1", role: "TENANT", departmentId: null }
  assert.equal(await resolveRequestDepartment({ type: "PLUMBING", author: tenant }, db), "d-maint")
  assert.equal(await resolveRequestDepartment({ type: "CLEANING", author: tenant }, db), "d-clean", "подразделение с руководителем предпочтительнее")
  assert.equal(await resolveRequestDepartment({ type: "PLUMBING", author: head }, db), "d-maint", "задача руководителя — его подразделение")
  assert.equal(await resolveRequestDepartment({ type: "CLEANING", author: head }, db), "d-maint", "даже если категория чужая")
  assert.equal(
    await resolveRequestDepartment({ type: "CLEANING", author: { id: "a", role: "ADMIN", departmentId: null }, assignedToId: "m1" }, db),
    "d-m1",
    "администратор назначил сотрудника подразделения",
  )
})

test("А1/А9: в исполнители — только сотрудники и руководители, руководителю — его подразделение", async () => {
  const seen: Array<Record<string, unknown>> = []
  const db = {
    department: { findMany: async () => [{ headId: "h1", deputyId: null }] },
    user: {
      findMany: async (args: { where: object }) => {
        seen.push(args.where as Record<string, unknown>)
        return [{ id: "m1", firstName: "Иван", lastName: "Мастеров", role: "EMPLOYEE" as const, departmentId: "d1" }]
      },
    },
  }
  const forAdmin = await listAssignableUsers({ id: "a", role: "ADMIN", departmentId: null }, [], db)
  assert.deepEqual(seen[0], { isActive: true, role: { in: ["EMPLOYEE", "DEPT_HEAD"] } })
  assert.deepEqual(forAdmin, [{ id: "m1", name: "Иван Мастеров", role: "EMPLOYEE", departmentId: "d1" }])

  await listAssignableUsers(head, ["d1"], db)
  assert.deepEqual(seen[1], {
    isActive: true,
    role: { in: ["EMPLOYEE", "DEPT_HEAD"] },
    OR: [{ id: "head-1" }, { departmentId: { in: ["d1"] } }, { id: { in: ["h1"] } }],
  })
  assert.deepEqual(await listAssignableUsers({ id: "c", role: "CONTRACT_OFFICER", departmentId: null }, [], db), [])
  assert.equal(await canAssignTo(head, ["d1"], "m1", db), true)
  assert.equal(await canAssignTo(head, ["d1"], "stranger", db), false)
})

test("А1: список исполнителей — отдельный маршрут для администратора и руководителя, /api/users остаётся закрытым", () => {
  const env = { UKETRO_FEATURE_HELPDESK: "true" }
  const allowed = (path: string, role: "ADMIN" | "DEPT_HEAD" | "EMPLOYEE" | "CONTRACT_OFFICER" | "TENANT") =>
    canRenderStage1Surface(getStage1Surface(path, "GET", { env }), role)
  assert.equal(allowed("/api/helpdesk/assignees", "DEPT_HEAD"), true)
  assert.equal(allowed("/api/helpdesk/assignees", "ADMIN"), true)
  for (const role of ["EMPLOYEE", "CONTRACT_OFFICER", "TENANT"] as const) assert.equal(allowed("/api/helpdesk/assignees", role), false, role)
  assert.equal(allowed("/api/users", "DEPT_HEAD"), false)
})

// ---------- А2: договорной отдел и платные работы ----------

test("А2: короткий номер заявки находится без учёта регистра и «#»", () => {
  assert.equal(parseRequestShortCode("FG536F"), "FG536F")
  assert.equal(parseRequestShortCode(" #fg536f "), "FG536F")
  assert.equal(parseRequestShortCode("cmabcdefghijklmnopqrstuvwx"), null, "полный id не короткий номер")
  assert.equal(parseRequestShortCode("AB"), null)

  assert.deepEqual(requestIdMatch("FG536F"), { OR: [{ id: "FG536F" }, { id: { endsWith: "FG536F", mode: "insensitive" } }] })
  assert.deepEqual(requestIdMatch("#fg536f"), { OR: [{ id: "#fg536f" }, { id: { endsWith: "FG536F", mode: "insensitive" } }] })
  assert.deepEqual(requestIdMatch("cmabcdefghijklmnopqrstuvwx"), { id: "cmabcdefghijklmnopqrstuvwx" })
})

test("А2: договорной отдел открывает любую заявку, остальные — по правилам карточки", () => {
  const access = { OR: [{ assignedToId: "u" }] }
  assert.deepEqual(paidWorkVisibleWhere({ id: "co", role: "CONTRACT_OFFICER", departmentId: null }, access), {})
  assert.equal(paidWorkVisibleWhere({ id: "a", role: "ADMIN", departmentId: null }, access), access)
})

const officer = { id: "co-1", role: "CONTRACT_OFFICER", departmentId: null }
const FULL_ID = "cm0xyz1234567890abcdefFG536F"

function paidWorkRow(over: Partial<PaidWorkRow> = {}): PaidWorkRow {
  return {
    requestId: FULL_ID,
    subject: "Замена розетки",
    paidWorkStatus: "NOT_REQUIRED",
    requestStatus: "NEW",
    externalAddress: "",
    premiseLabel: "Корпус 1, помещение 5",
    assigneeName: null,
    approval: null,
    ...over,
  }
}

function paidWorkApi(overrides: Partial<PaidWorkDeps> = {}) {
  const calls: { find: string[]; applied: string[]; queue: string[][] } = { find: [], applied: [], queue: [] }
  const deps: PaidWorkDeps = {
    env: { UKETRO_FEATURE_PAID_WORKS: "true" },
    requireSameOrigin() {},
    requireUser: async () => officer,
    async listQueue(filter) {
      calls.queue.push(filter.paidStatuses)
      return []
    },
    async findPaidWork(requestId) {
      calls.find.push(requestId)
      return requestId === "FG536F" || requestId === FULL_ID ? paidWorkRow() : null
    },
    async applyChange(requestId) {
      calls.applied.push(requestId)
      return { eventId: "e1" }
    },
    onDecision: async () => null,
    addDocument: async () => null,
    ...overrides,
  }
  return { api: createPaidWorkHandlers(deps), calls }
}

test("А2: карточка и действие открываются по короткому номеру, запись идёт по полному id", async () => {
  const { api, calls } = paidWorkApi()
  const context = { params: Promise.resolve({ requestId: "FG536F" }) }
  const one = await api.GET_ONE(new Request("http://localhost/api/paid-works/FG536F"), context)
  assert.equal(one.status, 200)
  assert.equal((await one.json()).paidWork.requestId, FULL_ID)

  const patched = await api.PATCH(
    new Request("http://localhost/api/paid-works/FG536F", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "require", basis: "Договор 12, категория: электрика" }),
    }),
    context,
  )
  assert.equal(patched.status, 200)
  assert.deepEqual(calls.applied, [FULL_ID])
})

test("А12: оплаченные работы запрашиваются отдельно и не теряются бесследно", async () => {
  const { api, calls } = paidWorkApi()
  await api.GET(new Request("http://localhost/api/paid-works"))
  await api.GET(new Request("http://localhost/api/paid-works?include=paid"))
  assert.deepEqual(calls.queue[0], ["PENDING", "AWAITING_PAYMENT", "APPROVED_BEFORE_PAYMENT"])
  assert.deepEqual(calls.queue[1], ["PENDING", "AWAITING_PAYMENT", "APPROVED_BEFORE_PAYMENT", "APPROVED_PAID"])
})

// ---------- А3: заявки на аренду с ПДн ----------

test("А3: «Входящие» и /api/leads открыты только администратору и договорному отделу", () => {
  const env = { UKETRO_FEATURE_LEADS: "true" }
  const open = (path: string, method: string, role: "ADMIN" | "DEPT_HEAD" | "EMPLOYEE" | "CONTRACT_OFFICER" | "TENANT") =>
    canRenderStage1Surface(getStage1Surface(path, method, { env }), role)
  for (const [path, method] of [["/api/leads", "GET"], ["/api/leads/x1", "PATCH"], ["/api/leads/x1/convert", "POST"], ["/admin/leads", "GET"]] as const) {
    assert.equal(open(path, method, "ADMIN"), true, `${method} ${path} ADMIN`)
    assert.equal(open(path, method, "CONTRACT_OFFICER"), true, `${method} ${path} CONTRACT_OFFICER`)
    for (const role of ["DEPT_HEAD", "EMPLOYEE", "TENANT"] as const) assert.equal(open(path, method, role), false, `${method} ${path} ${role}`)
  }
  assert.equal(canUseLeadDesk("DEPT_HEAD"), false)
  assert.equal(canUseLeadDesk("ADMIN"), true)
})

// ---------- А4: мастер не попадает в /admin ----------

function employeeProxy(env: Record<string, string>) {
  return createProxy({
    readSession: async () => ({ userId: "emp-1", role: "EMPLOYEE", sessionId: "s1" }) as never,
    env: { APP_BASE_URL: "https://uketro.ru", UKETRO_FEATURE_HELPDESK: "true", ...env } as never,
  })
}

test("А4: мастер на /admin и /admin/* попадает в кабинет сотрудника, со ссылки на заявку — на задание, со счётчиков — на /employee/meters, а тарифы/начисления дают 404", async () => {
  const proxy = employeeProxy({ UKETRO_FEATURE_EMPLOYEE_CABINET: "true", UKETRO_FEATURE_METERS: "true" })
  const root = await proxy(new NextRequest("https://uketro.ru/admin"))
  assert.equal(root.status, 307)
  assert.equal(new URL(root.headers.get("location")!).pathname, "/employee")
  const list = await proxy(new NextRequest("https://uketro.ru/admin/requests"))
  assert.equal(new URL(list.headers.get("location")!).pathname, "/employee")
  const card = await proxy(new NextRequest("https://uketro.ru/admin/requests/r42"))
  assert.equal(new URL(card.headers.get("location")!).pathname, "/employee/tasks/r42")
  const meters = await proxy(new NextRequest("https://uketro.ru/admin/meters"))
  assert.equal(meters.status, 307)
  assert.equal(new URL(meters.headers.get("location")!).pathname, "/employee/meters")
  const tariffs = await proxy(new NextRequest("https://uketro.ru/admin/tariffs"))
  assert.equal(tariffs.status, 404)
  const charges = await proxy(new NextRequest("https://uketro.ru/admin/charges"))
  assert.equal(charges.status, 404)
  const own = await proxy(new NextRequest("https://uketro.ru/employee"))
  assert.equal(own.headers.get("location"), null, "свой кабинет открывается")
  const ownMeters = await proxy(new NextRequest("https://uketro.ru/employee/meters"))
  assert.equal(ownMeters.headers.get("location"), null, "мобильный раздел счётчиков открывается")
})

test("А4: без кабинета сотрудника мастер работает в /admin, как раньше", async () => {
  const proxy = employeeProxy({})
  const response = await proxy(new NextRequest("https://uketro.ru/admin/requests"))
  assert.equal(response.headers.get("location"), null)
})

// ---------- В1–В2: русский язык и цифры ----------

test("В1: служебные коды ошибок показываются по-русски, русские сообщения не трогаются", () => {
  assert.equal(apiErrorText("FEATURE_DISABLED"), "Этот раздел недоступен для вашей роли.")
  assert.equal(apiErrorText("INVALID_PASSWORD"), "Пароль не подходит: он должен быть не короче 12 символов.")
  assert.equal(apiErrorText("Исполнитель не найден."), "Исполнитель не найден.")
  assert.equal(apiErrorText("SOMETHING_NEW", "Не удалось сохранить."), "Не удалось сохранить.")
  assert.equal(apiErrorText(undefined, "Запасной текст"), "Запасной текст")
})

test("В1: журнал действий — русские названия событий и значения, даты по Новосибирску", () => {
  assert.equal(auditActionLabel("paid_work.record_payment"), "Отмечена оплата")
  assert.equal(auditActionLabel("paid_work.approve"), "Платные работы согласованы")
  assert.equal(auditActionLabel("request.assign"), "Назначен исполнитель")
  assert.equal(auditActionLabel("user.create"), "Создан пользователь")
  assert.equal(auditActionLabel("inquiry.assign"), "Обращение: назначен исполнитель")
  assert.equal(auditActionLabel("unknown.thing"), "Служебное действие")
  assert.equal(formatAuditValue("role", "DEPT_HEAD"), "Руководитель подразделения")
  assert.equal(formatAuditValue("paidWorkStatus", "APPROVED_PAID"), "Согласовано и оплачено")
  assert.equal(formatAuditValue("isActive", false), "Нет")
  assert.match(formatAuditValue("paidAt", "2026-11-30T05:00:00.000Z"), /^30\.11\.2026, 12:00$/)
})

test("В2: этаж и площадь по-русски", () => {
  assert.equal(floorLabel(0), "Цокольный")
  assert.equal(floorLabel(3), "3 этаж")
  assert.equal(formatArea(3961.7), "3\u00A0961,7\u00A0м²")
})

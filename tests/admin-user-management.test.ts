import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { NextRequest } from "next/server"
import type { UserRole } from "@prisma/client"
import { activeUsersWhere, createUsersCollectionHandlers } from "../lib/users/users-collection-route"
import { userListWhere } from "../lib/users/user-list-query"
import { serializeUser } from "../lib/user-serializers"
import { createUserItemHandlers } from "../lib/users/user-item-route"
import { hashPassword } from "../lib/auth"

type StoredUser = {
  id: string
  email: string
  firstName: string
  lastName: string
  phone: string
  role: string
  password: string
  isActive: boolean
  sessionVersion: number
  createdAt: Date
  premiseId: string | null
  departmentId?: string | null
}

function memoryUsers() {
  const users = new Map<string, StoredUser>()
  const revoked: string[] = []
  const audits: Array<Record<string, unknown>> = []
  const journal: Array<Record<string, unknown>> = []
  const failAudit = { value: false }
  const listCalls: Array<{ where: unknown; skip?: number; take?: number }> = []
  let seq = 1

  const collection = createUsersCollectionHandlers({
    requireCurrentUser: async (request) => {
      const role = request.headers.get("x-test-role")
      if (!role) return null
      return { id: "actor-1", role, isActive: true, email: "actor@uketro.ru", firstName: "A", lastName: "B" }
    },
    findUserByEmail: async (email) => [...users.values()].find((user) => user.email === email) ?? null,
    listUsers: async (args) => {
      listCalls.push(args)
      return [...users.values()].map((user) =>
        serializeUser({ ...user, role: user.role as UserRole, companyName: "", inn: "", kpp: "", legalAddress: "" }),
      )
    },
    countUsers: async () => users.size,
    createUser: async (input) => {
      const user: StoredUser = {
        id: `user-${seq++}`,
        email: input.email,
        firstName: input.firstName,
        lastName: input.lastName,
        phone: input.phone,
        role: input.role,
        password: input.passwordHash,
        isActive: input.isActive,
        sessionVersion: 1,
        createdAt: new Date("2026-08-24T00:00:00.000Z"),
        premiseId: null,
      }
      users.set(user.id, user)
      return user
    },
    writeSecurityAudit: async (event) => {
      audits.push(event as unknown as Record<string, unknown>)
    },
    hashPassword,
    bindTenant: async (input) => {
      if (input.premiseId !== "p1") throw new Error("PREMISE_NOT_FOUND")
      const user = users.get(input.userId)
      if (user) user.premiseId = input.premiseId
      return { premiseId: input.premiseId, contractCreated: Boolean(input.contract) }
    },
  })

  const item = createUserItemHandlers({
    requireCurrentUser: async (request) => {
      const role = request.headers.get("x-test-role")
      if (!role) return null
      return { id: "actor-1", role, isActive: true, email: "actor@uketro.ru", firstName: "A", lastName: "B" }
    },
    findUserById: async (id) => users.get(id) ?? null,
    findPremiseById: async (id) => (id === "p1" ? { id } : null),
    findUserByEmail: async (email) => [...users.values()].find((user) => user.email === email) ?? null,
    updateUser: async (id, patch, auditFor) => {
      const user = users.get(id)
      if (!user) return null
      // Как транзакция в production: при ошибке журнала пользователь остаётся прежним.
      const snapshot = { ...user }
      if (patch.firstName !== undefined) user.firstName = patch.firstName
      if (patch.lastName !== undefined) user.lastName = patch.lastName
      if (patch.phone !== undefined) user.phone = patch.phone
      if (patch.isActive !== undefined) {
        user.isActive = patch.isActive
        if (!patch.isActive) user.sessionVersion += 1
      }
      if (patch.premiseId !== undefined) user.premiseId = patch.premiseId
      if (patch.email !== undefined) user.email = patch.email
      if (patch.role !== undefined) user.role = patch.role
      if (patch.departmentId !== undefined) user.departmentId = patch.departmentId
      if (patch.newPassword !== undefined) {
        user.password = patch.newPassword
        user.sessionVersion += 1
      }
      try {
        const entry = auditFor?.(user)
        if (entry) {
          if (failAudit.value) throw new Error("audit write failed")
          journal.push(entry as unknown as Record<string, unknown>)
        }
      } catch (error) {
        users.set(id, snapshot)
        throw error
      }
      return user
    },
    findActiveDepartmentById: async (id) => (id === "d1" ? { id } : null),
    revokeAllUserSessions: async (userId) => {
      revoked.push(userId)
    },
    writeSecurityAudit: async (event) => {
      audits.push(event as unknown as Record<string, unknown>)
    },
  })

  return { users, revoked, audits, journal, failAudit, listCalls, collection, item }
}

function request(path: string, init: { method?: string; role?: string; headers?: HeadersInit; body?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.role) headers.set("x-test-role", init.role)
  return new NextRequest(`https://uketro.ru${path}`, {
    method: init.method,
    headers,
    body: init.body,
  })
}

test("EMPLOYEE receives 403 from account-management routes", async () => {
  const { collection, item } = memoryUsers()
  const list = await collection.GET(request("/api/users", { role: "EMPLOYEE" }))
  const create = await collection.POST(
    request("/api/users", {
      method: "POST",
      role: "EMPLOYEE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Иван",
        lastName: "Петров",
        email: "ivan@company.ru",
        phone: "+70000000000",
        role: "TENANT",
        password: "temporary-pass",
      }),
    }),
  )
  const update = await item.PUT(
    request("/api/users/user-1", {
      method: "PUT",
      role: "EMPLOYEE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isActive: false }),
    }),
    { params: Promise.resolve({ id: "user-1" }) },
  )
  assert.equal(list.status, 403)
  assert.equal(create.status, 403)
  assert.equal(update.status, 403)
})

test("admin users common list is constrained to active accounts", () => {
  assert.deepEqual(activeUsersWhere(), { isActive: true })
  const routeSource = readFileSync(join(process.cwd(), "lib/users/users-collection-route.ts"), "utf8")
  assert.match(routeSource, /where:\s*activeUsersWhere\(\)/)
})

test("admin users list without parameters stays the full active list for selects", async () => {
  const { collection, listCalls } = memoryUsers()
  const response = await collection.GET(request("/api/users", { role: "ADMIN" }))
  assert.equal(response.status, 200)
  const body = (await response.json()) as Record<string, unknown>
  assert.deepEqual(Object.keys(body), ["users"])
  assert.deepEqual(listCalls, [{ where: { isActive: true } }])
})

test("admin users list by pages: filters, offset and the platform page shape", async () => {
  const { collection, listCalls } = memoryUsers()
  const response = await collection.GET(
    request(`/api/users?page=2&pageSize=5&q=${encodeURIComponent(" Иван  ООО ")}&role=TENANT&status=all`, { role: "ADMIN" }),
  )
  assert.equal(response.status, 200)
  const body = (await response.json()) as Record<string, unknown>
  assert.deepEqual(Object.keys(body).sort(), ["items", "page", "pageSize", "total"])
  assert.equal(body.page, 2)
  assert.equal(body.pageSize, 5)
  const where = userListWhere({ q: "Иван  ООО", role: "TENANT", status: "all" })
  assert.deepEqual(listCalls, [{ where, skip: 5, take: 5 }])
})

test("admin users list caps the page size, refuses unknown role or status and stays admin-only", async () => {
  const { collection, listCalls } = memoryUsers()
  const capped = await collection.GET(request("/api/users?pageSize=1000", { role: "ADMIN" }))
  assert.equal(((await capped.json()) as { pageSize: number }).pageSize, 100)
  assert.equal(listCalls[0]?.take, 100)

  for (const query of ["role=LANDLORD", "role=admin", "status=deleted"]) {
    const response = await collection.GET(request(`/api/users?${query}`, { role: "ADMIN" }))
    assert.equal(response.status, 400, query)
  }
  const employee = await collection.GET(request("/api/users?page=1", { role: "EMPLOYEE" }))
  assert.equal(employee.status, 403)
  const anonymous = await collection.GET(request("/api/users?page=1"))
  assert.equal(anonymous.status, 401)
  assert.equal(listCalls.length, 1)
})

test("ADMIN can create only TENANT EMPLOYEE or ADMIN and hashes the password", async () => {
  const { collection, users, audits } = memoryUsers()
  const created = await collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Анна",
        lastName: "Смирнова",
        email: "anna@company.ru",
        phone: "+70000000001",
        role: "TENANT",
        password: "temporary-pass",
      }),
    }),
  )
  assert.equal(created.status, 201)
  const body = await created.json()
  assert.equal("password" in body.user, false)
  const stored = [...users.values()][0]
  assert.ok(stored.password.startsWith("$2"))
  assert.notEqual(stored.password, "temporary-pass")
  assert.equal(audits.some((event) => event.type === "USER_CREATED"), true)
  assert.doesNotMatch(JSON.stringify(audits), /temporary-pass/)
  assert.doesNotMatch(JSON.stringify(audits), /\$2/)

  const landlord = await collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Лев",
        lastName: "Арендодатель",
        email: "landlord@company.ru",
        phone: "+70000000002",
        role: "LANDLORD",
        password: "temporary-pass",
      }),
    }),
  )
  assert.equal(landlord.status, 400)
})

test("deactivation revokes sessions and writes the required audit events", async () => {
  const api = memoryUsers()
  const created = await api.collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Олег",
        lastName: "Киселев",
        email: "oleg@company.ru",
        phone: "+70000000003",
        role: "EMPLOYEE",
        password: "temporary-pass",
      }),
    }),
  )
  const createdBody = await created.json()
  const id = createdBody.user.id as string
  api.audits.length = 0
  const updated = await api.item.PUT(
    request(`/api/users/${id}`, {
      method: "PUT",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isActive: false }),
    }),
    { params: Promise.resolve({ id }) },
  )
  assert.equal(updated.status, 200)
  assert.deepEqual(api.revoked, [id])
  assert.equal(api.users.get(id)?.isActive, false)
  assert.equal(api.users.get(id)?.sessionVersion, 2)
  const types = api.audits.map((event) => event.type)
  assert.ok(types.includes("USER_DEACTIVATED"))
  assert.ok(types.includes("SESSION_REVOKED"))
})

test("PUT accepts only isActive and rejects password role email name and unknown fields", async () => {
  const api = memoryUsers()
  const created = await api.collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Ника",
        lastName: "Орлова",
        email: "nika@company.ru",
        phone: "+70000000004",
        role: "ADMIN",
        password: "temporary-pass",
      }),
    }),
  )
  const id = ((await created.json()) as { user: { id: string } }).user.id
  for (const body of [
    { password: "new-password-12" },
    { role: "TENANT" },
    { name: "Другое Имя" },
    { isActive: false, extra: true },
  ]) {
    const response = await api.item.PUT(
      request(`/api/users/${id}`, {
        method: "PUT",
        role: "ADMIN",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id }) },
    )
    assert.equal(response.status, 400, JSON.stringify(body))
  }
})


test("PUT allowlist updates name phone and writes USER_UPDATED without secrets", async () => {
  const api = memoryUsers()
  const created = await api.collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Ника",
        lastName: "Орлова",
        email: "nika-edit@company.ru",
        phone: "+7000000004",
        role: "EMPLOYEE",
        password: "temporary-pass",
      }),
    }),
  )
  const id = ((await created.json()) as { user: { id: string } }).user.id
  api.audits.length = 0
  const response = await api.item.PUT(
    request(`/api/users/${id}`, {
      method: "PUT",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ firstName: "Анна", lastName: "Иванова", phone: "+79990001122" }),
    }),
    { params: Promise.resolve({ id }) },
  )
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.user.firstName, "Анна")
  assert.equal(body.user.phone, "+79990001122")
  assert.equal(body.user.email, "nika-edit@company.ru")
  assert.equal(body.user.role, "EMPLOYEE")
  assert.equal(api.audits.some((event) => event.type === "USER_UPDATED"), true)
  assert.doesNotMatch(JSON.stringify(api.audits), /temporary-pass/)
  assert.doesNotMatch(JSON.stringify(api.audits), /password/i)
})

test("PUT accepts email and newPassword but never role", async () => {
  const api = memoryUsers()
  const created = await api.collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Ника",
        lastName: "Орлова",
        email: "nika-mail@company.ru",
        phone: "+70000000004",
        role: "EMPLOYEE",
        password: "temporary-pass",
      }),
    }),
  )
  const id = ((await created.json()) as { user: { id: string } }).user.id
  const response = await api.item.PUT(
    request(`/api/users/${id}`, {
      method: "PUT",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "nika-new@company.ru", newPassword: "replacement-pass" }),
    }),
    { params: Promise.resolve({ id }) },
  )
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.user.email, "nika-new@company.ru")
  assert.equal(body.user.role, "EMPLOYEE")
  assert.doesNotMatch(JSON.stringify(body), /replacement-pass/)
})

test("PUT premiseId binds TENANT to an existing catalog premise and rejects missing or staff premiseId", async () => {
  const api = memoryUsers()
  const tenantCreated = await api.collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Арендатор",
        lastName: "Тестов",
        email: "tenant-edit@company.ru",
        phone: "+7000000010",
        role: "TENANT",
        password: "temporary-pass",
      }),
    }),
  )
  const tenantId = ((await tenantCreated.json()) as { user: { id: string } }).user.id
  const staffCreated = await api.collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Сотрудник",
        lastName: "Тестов",
        email: "staff-edit@company.ru",
        phone: "+7000000011",
        role: "EMPLOYEE",
        password: "temporary-pass",
      }),
    }),
  )
  const staffId = ((await staffCreated.json()) as { user: { id: string } }).user.id

  const missing = await api.item.PUT(
    request(`/api/users/${tenantId}`, {
      method: "PUT",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ premiseId: "missing-premise" }),
    }),
    { params: Promise.resolve({ id: tenantId }) },
  )
  assert.equal(missing.status, 422)

  const bound = await api.item.PUT(
    request(`/api/users/${tenantId}`, {
      method: "PUT",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ premiseId: "p1" }),
    }),
    { params: Promise.resolve({ id: tenantId }) },
  )
  assert.equal(bound.status, 200)
  const boundBody = await bound.json()
  assert.equal(boundBody.user.premiseId, "p1")

  const staff = await api.item.PUT(
    request(`/api/users/${staffId}`, {
      method: "PUT",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ premiseId: "p1" }),
    }),
    { params: Promise.resolve({ id: staffId }) },
  )
  assert.equal(staff.status, 422)
})

test("POST binds TENANT with premise and contract and rejects staff binding", async () => {
  const api = memoryUsers()
  const created = await api.collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Аренда",
        lastName: "Нова",
        email: "tenant-bind@company.ru",
        phone: "+70000000020",
        role: "TENANT",
        password: "temporary-pass",
        premiseId: "p1",
        contract: { number: "Д-BIND", dateStart: "2026-01-01" },
      }),
    }),
  )
  assert.equal(created.status, 201)
  const body = await created.json()
  assert.equal(body.user.premiseId, "p1")
  assert.ok(api.audits.some((row) => row.type === "USER_CREATED"))
  assert.ok(api.audits.some((row) => row.type === "CONTRACT_CREATED"))

  const plain = await api.collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Без",
        lastName: "Связки",
        email: "tenant-plain@company.ru",
        phone: "+70000000021",
        role: "TENANT",
        password: "temporary-pass",
      }),
    }),
  )
  assert.equal(plain.status, 201)
  assert.equal(((await plain.json()) as { user: { premiseId: string | null } }).user.premiseId, null)

  const staff = await api.collection.POST(
    request("/api/users", {
      method: "POST",
      role: "ADMIN",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Сотр",
        lastName: "Связ",
        email: "staff-bind@company.ru",
        phone: "+70000000022",
        role: "EMPLOYEE",
        password: "temporary-pass",
        premiseId: "p1",
      }),
    }),
  )
  assert.equal(staff.status, 422)
})


test("ADMIN moves an employee to DEPT_HEAD with a department and the change is journaled", async () => {
  const api = memoryUsers()
  api.users.set("emp-9", {
    id: "emp-9",
    email: "emp9@uketro.ru",
    firstName: "Иван",
    lastName: "Мастер",
    phone: "+70000000009",
    role: "EMPLOYEE",
    password: "x",
    isActive: true,
    sessionVersion: 1,
    createdAt: new Date("2026-08-24T00:00:00.000Z"),
    premiseId: null,
    departmentId: null,
  })
  const put = (body: unknown, id = "emp-9") =>
    api.item.PUT(
      request(`/api/users/${id}`, {
        method: "PUT",
        role: "ADMIN",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id }) },
    )

  assert.equal((await put({ departmentId: "missing" })).status, 422)
  const response = await put({ role: "DEPT_HEAD", departmentId: "d1" })
  assert.equal(response.status, 200)
  const user = ((await response.json()) as { user: { role: string; departmentId: string | null } }).user
  assert.equal(user.role, "DEPT_HEAD")
  assert.equal(user.departmentId, "d1")
  assert.equal(api.journal.length, 1)
  assert.equal(api.journal[0].action, "user.roleChange")
  assert.equal(api.journal[0].actorId, "actor-1")
  assert.deepEqual(api.journal[0].after, { role: "DEPT_HEAD", departmentId: "d1", isActive: true })

  api.users.set("actor-1", { ...api.users.get("emp-9")!, id: "actor-1", role: "ADMIN", email: "actor@uketro.ru" })
  const self = await put({ role: "EMPLOYEE" }, "actor-1")
  assert.equal(self.status, 400)
  assert.equal(((await self.json()) as { error: string }).error, "SELF_ROLE_CHANGE")
})

test("role change is rolled back when the journal entry cannot be written", async () => {
  const api = memoryUsers()
  api.users.set("emp-7", {
    id: "emp-7",
    email: "emp7@uketro.ru",
    firstName: "Пётр",
    lastName: "Мастер",
    phone: "+70000000007",
    role: "EMPLOYEE",
    password: "x",
    isActive: true,
    sessionVersion: 1,
    createdAt: new Date("2026-08-24T00:00:00.000Z"),
    premiseId: null,
    departmentId: null,
  })
  api.failAudit.value = true
  await assert.rejects(
    api.item.PUT(
      request("/api/users/emp-7", {
        method: "PUT",
        role: "ADMIN",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: "DEPT_HEAD", departmentId: "d1" }),
      }),
      { params: Promise.resolve({ id: "emp-7" }) },
    ),
    /audit write failed/,
  )
  assert.equal(api.users.get("emp-7")?.role, "EMPLOYEE")
  assert.equal(api.users.get("emp-7")?.departmentId, null)
  assert.equal(api.journal.length, 0)
})

import assert from "node:assert/strict"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import { ApiError } from "../lib/api/errors"
import {
  createCounterpartyTenantAccount,
  createCounterpartyTenantAccountRoute,
} from "../lib/leases/tenant-account"
import { generateTemporaryPassword, splitContactName } from "../lib/users/create-account"

type FakeCounterparty = {
  id: string
  name: string
  inn: string | null
  kpp: string | null
  legalAddress: string
  phones: string[]
  portalUserId: string | null
  portalUser: { id: string; email: string; isActive: boolean; role: string } | null
}

function makeFakeTenantDb(initialCounterparty: FakeCounterparty | null) {
  const counterparty = initialCounterparty ? { ...initialCounterparty } : null
  const users = new Map<
    string,
    {
      id: string
      email: string
      firstName: string
      lastName: string
      phone: string
      role: string
      password: string
      companyName: string
      inn: string
      kpp: string
      legalAddress: string
      isActive: boolean
      createdAt: Date
      departmentId: string | null
    }
  >()
  const securityAudits: unknown[] = []
  const bizAudits: unknown[] = []

  const db = {
    counterpartyRecord: counterparty,
    users,
    securityAudits,
    bizAudits,
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(db),
    counterparty: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        counterparty && counterparty.id === where.id ? counterparty : null,
      update: async ({ where, data }: { where: { id: string }; data: { portalUserId: string } }) => {
        if (counterparty && counterparty.id === where.id) {
          counterparty.portalUserId = data.portalUserId
          const linked = [...users.values()].find((item) => item.id === data.portalUserId)
          counterparty.portalUser = linked
            ? { id: linked.id, email: linked.email, isActive: linked.isActive, role: linked.role }
            : null
        }
        return counterparty
      },
    },
    user: {
      findUnique: async ({ where }: { where: { email: string } }) => users.get(where.email) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const record = {
          id: `u-tenant-${users.size + 1}`,
          email: String(data.email),
          firstName: String(data.firstName),
          lastName: String(data.lastName),
          phone: String(data.phone ?? ""),
          role: String(data.role),
          password: String(data.password),
          companyName: String(data.companyName ?? ""),
          inn: String(data.inn ?? ""),
          kpp: String(data.kpp ?? ""),
          legalAddress: String(data.legalAddress ?? ""),
          isActive: Boolean(data.isActive),
          createdAt: new Date("2026-12-08T10:00:00Z"),
          departmentId: null,
        }
        users.set(record.email, record)
        return record
      },
    },
  }
  return db
}

const sampleCounterparty: FakeCounterparty = {
  id: "cp-1",
  name: "ООО Ромашка",
  inn: "5401234567",
  kpp: "540101001",
  legalAddress: "г. Новосибирск",
  phones: ["+7 (383) 200-00-01"],
  portalUserId: null,
  portalUser: null,
}

test("RBAC: CONTRACT_OFFICER и другие не-ADMIN роли не могут создать учётную запись арендатора (403/404)", async () => {
  const db = makeFakeTenantDb(sampleCounterparty)
  for (const role of ["CONTRACT_OFFICER", "DEPT_HEAD", "EMPLOYEE", "TENANT"]) {
    await assert.rejects(
      createCounterpartyTenantAccount(
        { id: "u-non-admin", role },
        "cp-1",
        { email: "office@romashka.ru", contactName: "ООО Ромашка", passwordMode: "generate", sendInvite: false },
        {
          db: db as unknown as PrismaClient,
          hashPassword: async (raw) => `hash:${raw}`,
          writeSecurityAudit: async () => undefined,
          audit: async () => undefined,
        },
      ),
      (error: unknown) => error instanceof ApiError && error.status === 403 && error.code === "FORBIDDEN",
      role,
    )
  }

  // HTTP-маршрут возвращает 403 для CONTRACT_OFFICER (при прямом вызове без proxy) и 201 для ADMIN.
  const route = createCounterpartyTenantAccountRoute({
    client: db as unknown as PrismaClient,
    loadActor: async (request) => {
      const role = request.headers.get("x-role")
      return role
        ? { id: "actor-1", role: role as "ADMIN" | "CONTRACT_OFFICER", email: "a@uketro.ru", firstName: "А", lastName: "Б", departmentId: null, sessionId: "s" }
        : null
    },
    hashPassword: async (raw) => `hash:${raw}`,
    writeSecurityAudit: async (event) => void db.securityAudits.push(event),
    audit: async (entry) => void db.bizAudits.push(entry),
    generatePassword: () => "GenPass#2026Abcd",
    sendInvite: async () => "queued",
  })

  const makeReq = (role: string) =>
    new Request("https://uketro.test/api/admin/counterparties/cp-1/tenant-account", {
      method: "POST",
      headers: { "content-type": "application/json", "x-role": role },
      body: JSON.stringify({
        email: "office@romashka.ru",
        contactName: "ООО Ромашка",
        passwordMode: "generate",
        sendInvite: true,
      }),
    })

  // HTTP-маршрут с withAuth скрывает админский эндпоинт для CONTRACT_OFFICER через 404 (fail-closed) и возвращает 201 для ADMIN.
  const officerRes = await route(makeReq("CONTRACT_OFFICER"), { params: Promise.resolve({ id: "cp-1" }) })
  assert.equal(officerRes.status, 404)
  assert.equal(db.users.size, 0)

  const adminRes = await route(makeReq("ADMIN"), { params: Promise.resolve({ id: "cp-1" }) })
  assert.equal(adminRes.status, 201)
  assert.equal(adminRes.headers.get("cache-control"), "no-store")
  const payload = (await adminRes.json()) as {
    user: { id: string; email: string; role: string }
    counterparty: { id: string; portalUserId: string; hasActivePortalAccount: boolean; portalAccountEmail: string }
    temporaryPassword: string | null
    inviteStatus: string
  }
  assert.equal(payload.user.role, "TENANT")
  assert.equal(payload.user.email, "office@romashka.ru")
  assert.equal(payload.counterparty.hasActivePortalAccount, true)
  assert.equal(payload.counterparty.portalUserId, payload.user.id)
  assert.equal(payload.temporaryPassword, "GenPass#2026Abcd")
  assert.equal(payload.inviteStatus, "queued")
  assert.equal(db.counterpartyRecord?.portalUserId, payload.user.id)

  // Пароль не должен попадать ни в бизнес-аудит, ни в журнал безопасности.
  const auditDump = JSON.stringify({ sec: db.securityAudits, biz: db.bizAudits })
  assert.ok(!auditDump.includes("GenPass#2026Abcd"), "пароль не должен логироваться в аудит")
  assert.equal(db.securityAudits.length, 1)
  assert.equal(db.bizAudits.length, 1)
})

test("повторное создание для уже подключённого контрагента и дубликат email возвращают 409; короткий ручной пароль — 400", async () => {
  const db = makeFakeTenantDb(sampleCounterparty)
  const admin = { id: "u-admin", role: "ADMIN" }
  const deps = {
    db: db as unknown as PrismaClient,
    hashPassword: async (raw: string) => `hash:${raw}`,
    writeSecurityAudit: async () => undefined,
    audit: async () => undefined,
  }

  await assert.rejects(
    createCounterpartyTenantAccount(
      admin,
      "cp-1",
      { email: "office@romashka.ru", contactName: "Ромашка", passwordMode: "manual", password: "short", sendInvite: false },
      deps,
    ),
    (error: unknown) => error instanceof ApiError && error.status === 400 && error.code === "PASSWORD_TOO_SHORT",
  )

  const ok = await createCounterpartyTenantAccount(
    admin,
    "cp-1",
    {
      email: "office@romashka.ru",
      contactName: "Ромашка",
      passwordMode: "manual",
      password: "ManualStrongPassword123",
      sendInvite: false,
    },
    deps,
  )
  assert.equal(ok.temporaryPassword, null)
  assert.equal(ok.inviteStatus, "skipped")
  assert.equal(ok.user.name, "Ромашка")

  await assert.rejects(
    createCounterpartyTenantAccount(
      admin,
      "cp-1",
      { email: "second@romashka.ru", contactName: "Ромашка", passwordMode: "generate", sendInvite: false },
      deps,
    ),
    (error: unknown) => error instanceof ApiError && error.status === 409 && error.code === "ALREADY_HAS_PORTAL_ACCOUNT",
  )
})

test("generateTemporaryPassword и splitContactName формируют корректные значения без англицизмов", () => {
  const generated = generateTemporaryPassword()
  assert.ok(generated.length >= 12)
  assert.match(generated, /[A-Z]/)
  assert.match(generated, /[a-z]/)
  assert.match(generated, /[0-9]/)

  assert.deepEqual(splitContactName("Ромашка"), { firstName: "Ромашка", lastName: "" })
  assert.deepEqual(splitContactName("Иван Петров Сидоров"), { firstName: "Иван", lastName: "Петров Сидоров" })
})

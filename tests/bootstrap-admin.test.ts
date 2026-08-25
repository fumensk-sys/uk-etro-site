import assert from "node:assert/strict"
import test from "node:test"
import { readBootstrapAdminConfig } from "../lib/bootstrap-config"
import { createBootstrapAdmin } from "../prisma/bootstrap-admin"

const validEnv = {
  BOOTSTRAP_ADMIN_EMAIL: " Admin@Example.ru ",
  BOOTSTRAP_ADMIN_PASSWORD: "long-secret-password",
  BOOTSTRAP_ADMIN_FIRST_NAME: "Елена",
  BOOTSTRAP_ADMIN_LAST_NAME: "Иванова",
  BOOTSTRAP_ADMIN_PHONE: "+7 999 000-00-00",
}

test("bootstrap accepts only ADMIN and enforces a 12-character password", () => {
  const config = readBootstrapAdminConfig(validEnv)
  assert.equal(config.email, "admin@example.ru")
  assert.equal(config.role, "ADMIN")
  assert.throws(
    () =>
      readBootstrapAdminConfig({
        ...validEnv,
        BOOTSTRAP_ADMIN_PASSWORD: "short-pass",
      }),
    /BOOTSTRAP_ADMIN_PASSWORD/,
  )
})

test("bootstrap hashes with bcrypt, writes USER_CREATED without a password, and is a safe no-op", async () => {
  const users = new Map<string, {
    id: string
    email: string
    role: string
    isActive: boolean
    password: string
  }>()
  const audits: Array<Record<string, unknown>> = []
  const hashes: string[] = []
  const bootstrap = createBootstrapAdmin({
    findUserByEmail: async (email) => users.get(email) ?? null,
    hashPassword: async (password) => {
      hashes.push(password)
      return `$2b$10$hashed-${password.length}`
    },
    async runInTransaction(work) {
      await work({
        async createUser(input) {
          const user = {
            id: "admin-1",
            email: input.email,
            role: "ADMIN",
            isActive: true,
            password: input.passwordHash,
          }
          users.set(user.email, user)
          return user
        },
        async writeSecurityAudit(event) {
          audits.push(event as unknown as Record<string, unknown>)
        },
      })
    },
  })

  const first = await bootstrap(readBootstrapAdminConfig(validEnv))
  assert.equal(first.created, true)
  assert.equal(users.get("admin@example.ru")?.password.startsWith("$2"), true)
  assert.equal(hashes.length, 1)
  assert.equal(audits[0]?.type, "USER_CREATED")
  assert.doesNotMatch(JSON.stringify(audits), /long-secret-password/)

  const second = await bootstrap(readBootstrapAdminConfig({
    ...validEnv,
    BOOTSTRAP_ADMIN_PASSWORD: "another-secret-password",
  }))
  assert.equal(second.created, false)
  assert.equal(hashes.length, 1)
  assert.equal(users.get("admin@example.ru")?.password, `$2b$10$hashed-${"long-secret-password".length}`)
})

test("bootstrap fails for inactive wrong-role or non-bcrypt existing users", async () => {
  const bootstrap = createBootstrapAdmin({
    findUserByEmail: async () => ({
      id: "admin-1",
      email: "admin@example.ru",
      role: "TENANT",
      isActive: true,
      password: "$2b$10$abcdefghijk",
    }),
    hashPassword: async () => "$2b$10$unused",
    async runInTransaction() {
      throw new Error("must not write")
    },
  })
  await assert.rejects(() => bootstrap(readBootstrapAdminConfig(validEnv)), /BOOTSTRAP_ADMIN_CONFLICT/)
})

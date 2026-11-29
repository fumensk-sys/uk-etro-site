/**
 * Полное удаление тестовых объектов (задача владельца): только ADMIN, всем остальным 404.
 * Проверяются и правила поверхности (proxy), и сам обработчик (защита в глубину).
 */
import assert from "node:assert/strict"
import test from "node:test"
import { NextRequest } from "next/server"
import { createAdminDeleteHandler } from "../lib/admin-delete/handler"
import { buildInventory } from "../scripts/audit/rbac-inventory"

const DELETE_ROUTES = [
  { path: "/api/inquiries/:id", capability: "UKETRO_FEATURE_INQUIRIES" },
  { path: "/api/requests/:id", capability: "UKETRO_FEATURE_HELPDESK" },
  { path: "/api/mail/messages/:id", capability: "UKETRO_FEATURE_MAIL" },
] as const

const key = (entry: { method: string; path: string }) => `${entry.method} ${entry.path}`

test("DELETE-маршруты зарегистрированы в поверхности и открыты только ADMIN", () => {
  const inventory = buildInventory()
  for (const route of DELETE_ROUTES) {
    const entry = inventory.find((item) => item.method === "DELETE" && item.path === route.path)
    assert.ok(entry, `нет правила поверхности для ${route.path}`)
    assert.deepEqual(entry.roles, ["ADMIN"], key(entry))
    assert.equal(entry.surface, "roles")
  }
})

async function withEnv(name: string, run: () => Promise<void>) {
  const previous = process.env[name]
  process.env[name] = "true"
  try {
    await run()
  } finally {
    if (previous === undefined) delete process.env[name]
    else process.env[name] = previous
  }
}

test("ADMIN удаляет, а EMPLOYEE, DEPT_HEAD, CONTRACT_OFFICER и TENANT получают 404", async () => {
  await withEnv("UKETRO_FEATURE_INQUIRIES", async () => {
    const calls: string[] = []
    const handler = createAdminDeleteHandler({
      capability: "inquiries",
      requireUser: async (request) => ({ id: "actor-1", role: request.headers.get("x-test-role") ?? "" }),
      async remove({ id, actorId }) {
        calls.push(`${actorId}:${id}`)
        return { found: true, label: "№ 7" }
      },
    })

    const request = (role: string) =>
      new NextRequest("https://uketro.ru/api/inquiries/inq-1", {
        method: "DELETE",
        headers: { "x-test-role": role },
      })
    const context = { params: Promise.resolve({ id: "inq-1" }) }

    for (const role of ["EMPLOYEE", "DEPT_HEAD", "CONTRACT_OFFICER", "TENANT"]) {
      const response = await handler(request(role), context)
      assert.equal(response.status, 404, role)
      assert.deepEqual(await response.json(), { error: "NOT_FOUND" })
    }
    assert.deepEqual(calls, [], "чужие роли не должны доходить до удаления")

    const ok = await handler(request("ADMIN"), context)
    assert.equal(ok.status, 200)
    assert.deepEqual(await ok.json(), { deleted: true, id: "inq-1", label: "№ 7" })
    assert.deepEqual(calls, ["actor-1:inq-1"])
  })
})

test("отсутствующий объект даёт 404, а выключенный модуль скрывает маршрут", async () => {
  await withEnv("UKETRO_FEATURE_INQUIRIES", async () => {
    const missing = createAdminDeleteHandler({
      capability: "inquiries",
      requireUser: async () => ({ id: "actor-1", role: "ADMIN" }),
      remove: async () => ({ found: false }),
    })
    const response = await missing(new NextRequest("https://uketro.ru/api/inquiries/none", { method: "DELETE" }), {
      params: Promise.resolve({ id: "none" }),
    })
    assert.equal(response.status, 404)
  })

  const previous = process.env.UKETRO_FEATURE_MAIL
  delete process.env.UKETRO_FEATURE_MAIL
  try {
    let called = false
    const handler = createAdminDeleteHandler({
      capability: "mail",
      requireUser: async () => ({ id: "actor-1", role: "ADMIN" }),
      remove: async () => {
        called = true
        return { found: true, label: "x" }
      },
    })
    const response = await handler(new NextRequest("https://uketro.ru/api/mail/messages/m1", { method: "DELETE" }), {
      params: Promise.resolve({ id: "m1" }),
    })
    assert.equal(response.status, 404)
    assert.equal(called, false)
  } finally {
    if (previous !== undefined) process.env.UKETRO_FEATURE_MAIL = previous
  }
})

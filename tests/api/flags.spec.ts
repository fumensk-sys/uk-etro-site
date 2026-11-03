import { capabilityEnvName } from "../../lib/capabilities"
import { allModuleRoutes } from "../../lib/surface/registry"
import type { RouteRule } from "../../lib/surface/types"
import { SAME_ORIGIN } from "../fixtures/auth"
import type { SessionAccount } from "../fixtures/data"
import { isFeatureOn } from "../fixtures/env"
import { expect, test } from "../fixtures/test"

/**
 * Флаги модулей (сквозная проверка «Флаги», docs/TEST-PLAN.md; контракт платформы, раздел 8).
 * Маршрут модуля с выключенным флагом отвечает 404 любой роли, в том числе администратору.
 * Маршруты берутся из lib/surface/registry.ts, поэтому новый маршрут модуля попадает в проверку сам.
 * С флагами Этапа 2 (по умолчанию) все модули включены и проверять нечего: тест для E2E_FLAGS=production.
 */

const ACCOUNT_FOR_ROLE: Record<string, SessionAccount> = {
  ADMIN: "admin",
  DEPT_HEAD: "deptHead",
  CONTRACT_OFFICER: "contractOfficer",
  EMPLOYEE: "employee",
  TENANT: "tenantA",
}

/** Под кем стучаться: роль, которой маршрут открыт при включённом флаге. */
function accountFor(rule: RouteRule): SessionAccount | null {
  if (rule.access === "public" || rule.access === "machine") return null
  if (rule.access === "authenticated") return "admin"
  return ACCOUNT_FOR_ROLE[rule.access[0]] ?? "admin"
}

/** Пример адреса: параметры — заведомо несуществующие идентификаторы, «/*» — сам префикс. */
const samplePath = (pattern: string) => pattern.replace(/\/\*$/, "").replace(/:[^/]+/g, "e2e-missing")

const disabledRoutes = allModuleRoutes().filter((rule) => rule.capability && !isFeatureOn(capabilityEnvName(rule.capability)))

test("маршруты выключенных модулей отвечают 404 любой роли", async ({ apiAs }) => {
  test.skip(disabledRoutes.length === 0, "все модули включены: проверка для E2E_FLAGS=production")
  for (const rule of disabledRoutes) {
    const client = await apiAs(accountFor(rule))
    const path = samplePath(rule.path)
    for (const method of rule.methods) {
      const response = await client.fetch(path, {
        method,
        ...(method === "GET" ? {} : { headers: { ...SAME_ORIGIN, "Content-Type": "application/json" }, data: {} }),
      })
      expect.soft(response.status(), `${method} ${path} (${rule.capability})`).toBe(404)
    }
  }
})

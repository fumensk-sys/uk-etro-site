/** GET /api/admin/settings, GET|PATCH /api/admin/settings/<ключ> — протокол настройки, только ADMIN. */
import type { PrismaClient } from "@prisma/client"
import { ApiError } from "@/lib/api/errors"
import { createWithAuth, type AuthDeps } from "@/lib/api/with-auth"
import { prisma } from "@/lib/prisma"
import { getClientAddress } from "@/lib/security/request-security"
import { SETTING_DEFINITIONS, findSetting } from "./registry"

export type SettingsRouteDeps = AuthDeps & { client?: PrismaClient }

const ADMIN_ONLY = { roles: ["ADMIN"] as const }

export function createSettingsRoutes(deps: SettingsRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const client = () => deps.client ?? prisma

  function definition(key: string) {
    const found = findSetting(key)
    if (!found) throw new ApiError(404, "NOT_FOUND", "Параметр не найден.")
    return found
  }

  return {
    list: withAuth(async () => {
      const items = await Promise.all(
        SETTING_DEFINITIONS.map(async (item) => ({ key: item.key, title: item.title, value: await item.read(client()) })),
      )
      return Response.json({ items })
    }, ADMIN_ONLY),

    get: withAuth<{ key: string }>(async ({ params }) => {
      const item = definition(params.key)
      return Response.json({ key: item.key, title: item.title, value: await item.read(client()) })
    }, ADMIN_ONLY),

    update: withAuth<{ key: string }>(async ({ request, actor, params }) => {
      const item = definition(params.key)
      let body: unknown
      try {
        body = await request.json()
      } catch {
        throw new ApiError(400, "INVALID_JSON", "Тело запроса — JSON.")
      }
      const parsed = item.schema.safeParse(body)
      if (!parsed.success) {
        throw new ApiError(400, "VALIDATION_ERROR", "Некорректные значения параметра.", {
          issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        })
      }
      const meta = { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") }
      const value = await item.write(actor, parsed.data as never, meta, client())
      return Response.json({ key: item.key, title: item.title, value })
    }, ADMIN_ONLY),
  }
}

export const settingsRoutes = createSettingsRoutes()

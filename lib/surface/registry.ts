import type { RouteRule } from "./types"
import { routes as edo } from "./modules/edo"
import { routes as employee } from "./modules/employee"
import { routes as inquiries } from "./modules/inquiries"
import { routes as mail } from "./modules/mail"
import { routes as meters } from "./modules/meters"
import { routes as migration } from "./modules/migration"
import { routes as notifications } from "./modules/notifications"
import { routes as paidWorks } from "./modules/paidWorks"
import { routes as platform } from "./modules/platform"
import { routes as premises } from "./modules/premises"
import { routes as requests } from "./modules/requests"
import { routes as services } from "./modules/services"

// Общий реестр. Модули правят только свой файл в lib/surface/modules/.
export const MODULE_ROUTES: Readonly<Record<string, readonly RouteRule[]>> = {
  services,
  inquiries,
  requests,
  employee,
  notifications,
  paidWorks,
  meters,
  premises,
  mail,
  migration,
  edo,
  platform,
}

export function allModuleRoutes(): RouteRule[] {
  return Object.values(MODULE_ROUTES).flat()
}

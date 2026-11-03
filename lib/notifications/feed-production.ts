/** Лента уведомлений в рабочем окружении: Prisma и сессия из cookie. */
import { getCurrentUserFromRequest } from "@/lib/auth-server"
import { prisma } from "@/lib/prisma"
import { requireSameOrigin } from "@/lib/security/request-security"
import { createPrismaFeedStore } from "./feed"
import { createFeedHandlers } from "./feed-route"

export const feedHandlers = createFeedHandlers({
  getUser: getCurrentUserFromRequest,
  store: () => createPrismaFeedStore(prisma),
  requireSameOrigin: (request) => requireSameOrigin(request),
})

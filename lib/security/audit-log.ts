export const SECURITY_AUDIT_EVENT_TYPES = [
  "LOGIN_SUCCESS",
  "LOGIN_FAILURE",
  "PASSWORD_RESET_REQUEST",
  "PASSWORD_RESET_SUCCESS",
  "LOGOUT",
  "SESSION_REVOKED",
  "USER_CREATED",
  "USER_DEACTIVATED",
  "USER_UPDATED",
  "USER_INVITE_SENT",
  "CONTRACT_CREATED",
  "CONTRACT_ARCHIVED",
  "DOCUMENT_REPLACED",
  "LEAD_CREATED",
  "LEAD_PROCESSED",
  "REQUEST_CREATED",
  "COMMENT_ADDED",
  "PREMISE_TENANT_CHANGED",
] as const

export type SecurityAuditEventType = (typeof SECURITY_AUDIT_EVENT_TYPES)[number]

const FORBIDDEN_KEYS = new Set(["password", "cookie", "token", "authorization"])

export type SecurityAuditEvent = {
  type: SecurityAuditEventType
  success: boolean
  userId?: string | null
  normalizedEmail?: string | null
  ipAddress?: string | null
  userAgent?: string | null
  metadata?: Record<string, unknown> | null
}

function isForbiddenKey(key: string) {
  return FORBIDDEN_KEYS.has(key.toLowerCase())
}

function sanitizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeValue)
  if (!value || typeof value !== "object") return value
  const output: Record<string, unknown> = {}
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (isForbiddenKey(key)) continue
    output[key] = sanitizeValue(nested)
  }
  return output
}

export function sanitizeAuditEvent(event: SecurityAuditEvent): SecurityAuditEvent {
  const metadata = event.metadata ? (sanitizeValue(event.metadata) as Record<string, unknown>) : null
  return {
    type: event.type,
    success: event.success,
    userId: event.userId ?? null,
    normalizedEmail: event.normalizedEmail ?? null,
    ipAddress: event.ipAddress ?? null,
    userAgent: event.userAgent ?? null,
    metadata,
  }
}

export function createAuditWriter(deps: {
  persist: (event: SecurityAuditEvent) => Promise<void>
}) {
  return async function writeSecurityAudit(event: SecurityAuditEvent) {
    const sanitized = sanitizeAuditEvent(event)
    await deps.persist(sanitized)
  }
}

function getPrisma() {
  return require("../prisma").prisma as {
    securityAuditEvent: {
      create(args: {
        data: {
          type: string
          success: boolean
          userId: string | null
          normalizedEmail: string | null
          ipAddress: string | null
          userAgent: string | null
          metadata: string | null
        }
      }): Promise<unknown>
    }
  }
}

export const writeSecurityAudit = createAuditWriter({
  async persist(event) {
    await getPrisma().securityAuditEvent.create({
      data: {
        type: event.type,
        success: event.success,
        userId: event.userId ?? null,
        normalizedEmail: event.normalizedEmail ?? null,
        ipAddress: event.ipAddress ?? null,
        userAgent: event.userAgent ?? null,
        metadata: event.metadata ? JSON.stringify(event.metadata) : null,
      },
    })
  },
})

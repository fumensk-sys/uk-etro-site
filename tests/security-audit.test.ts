import assert from "node:assert/strict"
import test from "node:test"
import {
  SECURITY_AUDIT_EVENT_TYPES,
  createAuditWriter,
} from "../lib/security/audit-log"

test("audit event contract includes the approved stage-1 types", () => {
  assert.deepEqual([...SECURITY_AUDIT_EVENT_TYPES].sort(), [
    "COMMENT_ADDED",
    "CONTRACT_ARCHIVED",
    "CONTRACT_CREATED",
    "DOCUMENT_REPLACED",
    "LEAD_CREATED",
    "LEAD_PROCESSED",
    "LOGIN_FAILURE",
    "LOGIN_SUCCESS",
    "LOGOUT",
    "PASSWORD_RESET_REQUEST",
    "PASSWORD_RESET_SUCCESS",
    "PREMISE_TENANT_CHANGED",
    "REQUEST_CREATED",
    "SESSION_REVOKED",
    "USER_CREATED",
    "USER_DEACTIVATED",
    "USER_INVITE_SENT",
    "USER_UPDATED",
  ])
})

test("audit data contains no password cookie token or authorization property", async () => {
  const rows: Array<Record<string, unknown>> = []
  const writeSecurityAudit = createAuditWriter({
    async persist(event) {
      rows.push(event as unknown as Record<string, unknown>)
    },
  })

  await writeSecurityAudit({
    type: "LOGIN_FAILURE",
    success: false,
    userId: "user-1",
    normalizedEmail: "admin@uketro.ru",
    ipAddress: "10.0.0.1",
    userAgent: "test",
    metadata: {
      password: "secret",
      cookie: "uketro_session=abc",
      token: "reset-token",
      authorization: "Bearer abc",
      reason: "invalid-credentials",
    },
  })

  const serialized = JSON.stringify(rows[0])
  assert.doesNotMatch(serialized, /password/i)
  assert.doesNotMatch(serialized, /cookie/i)
  assert.doesNotMatch(serialized, /token/i)
  assert.doesNotMatch(serialized, /authorization/i)
  assert.equal((rows[0]?.metadata as { reason?: string } | undefined)?.reason, "invalid-credentials")
})

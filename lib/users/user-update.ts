const ALLOWED = new Set(["isActive", "firstName", "lastName", "phone", "premiseId", "email", "newPassword"])
const FORBIDDEN = new Set(["role", "password", "passwordHash"])

export type UserUpdatePatch = {
  isActive?: boolean
  firstName?: string
  lastName?: string
  phone?: string
  premiseId?: string | null
  email?: string
  newPassword?: string
}

function normalizeEmail(value: string) {
  return value.trim().toLowerCase()
}

export function parseUserUpdate(
  body: Record<string, unknown>,
  targetRole: string,
): { ok: true; patch: UserUpdatePatch } | { ok: false; status: 400 | 422; error: string } {
  const keys = Object.keys(body)
  if (keys.length === 0) return { ok: false, status: 400, error: "EMPTY" }
  if (keys.some((key) => FORBIDDEN.has(key))) return { ok: false, status: 400, error: "FORBIDDEN_FIELD" }
  if (keys.some((key) => !ALLOWED.has(key))) return { ok: false, status: 400, error: "UNKNOWN_FIELD" }

  const patch: UserUpdatePatch = {}
  if ("isActive" in body) {
    if (typeof body.isActive !== "boolean") return { ok: false, status: 400, error: "INVALID_IS_ACTIVE" }
    patch.isActive = body.isActive
  }
  for (const field of ["firstName", "lastName", "phone"] as const) {
    if (field in body) {
      if (typeof body[field] !== "string" || !String(body[field]).trim()) {
        return { ok: false, status: 400, error: "INVALID_NAME" }
      }
      patch[field] = String(body[field]).trim()
    }
  }
  if ("email" in body) {
    if (typeof body.email !== "string") return { ok: false, status: 400, error: "INVALID_EMAIL" }
    const email = normalizeEmail(body.email)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, status: 400, error: "INVALID_EMAIL" }
    patch.email = email
  }
  if ("newPassword" in body) {
    if (typeof body.newPassword !== "string" || body.newPassword.length < 12) {
      return { ok: false, status: 400, error: "INVALID_PASSWORD" }
    }
    patch.newPassword = body.newPassword
  }
  if ("premiseId" in body) {
    if (targetRole !== "TENANT") return { ok: false, status: 422, error: "PREMISE_ONLY_FOR_TENANT" }
    if (body.premiseId !== null && typeof body.premiseId !== "string") {
      return { ok: false, status: 400, error: "INVALID_PREMISE" }
    }
    patch.premiseId = body.premiseId as string | null
  }
  return { ok: true, patch }
}

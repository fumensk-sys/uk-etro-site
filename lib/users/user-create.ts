import { isCreatableRole, type ProductionRole } from "@/lib/role-policy"

const ALLOWED = new Set([
  "firstName",
  "lastName",
  "email",
  "phone",
  "role",
  "password",
  "name",
  "premiseId",
  "contract",
  "sendInvite",
])

export type UserCreateContract = {
  number: string
  dateStart: string
  dateEnd?: string | null
}

export type UserCreateValue = {
  firstName?: string
  lastName?: string
  name?: string
  email: string
  phone: string
  role: ProductionRole
  password: string
  premiseId?: string
  contract?: UserCreateContract
  sendInvite?: boolean
}

export function parseUserCreate(
  body: Record<string, unknown>,
): { ok: true; value: UserCreateValue } | { ok: false; status: 400 | 422; error: string } {
  const keys = Object.keys(body)
  if (keys.some((key) => !ALLOWED.has(key))) {
    return { ok: false, status: 422, error: "UNKNOWN_FIELD" }
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : ""
  const phone = typeof body.phone === "string" ? body.phone.trim() : ""
  const password = typeof body.password === "string" ? body.password : ""
  const role = typeof body.role === "string" ? body.role.trim() : ""
  if (!isCreatableRole(role)) {
    return { ok: false, status: 400, error: "INVALID_ROLE" }
  }

  const premiseId = typeof body.premiseId === "string" && body.premiseId.trim() ? body.premiseId.trim() : undefined
  let contract: UserCreateContract | undefined
  if ("contract" in body && body.contract != null) {
    if (typeof body.contract !== "object" || Array.isArray(body.contract)) {
      return { ok: false, status: 422, error: "INVALID_CONTRACT" }
    }
    const row = body.contract as Record<string, unknown>
    const number = typeof row.number === "string" ? row.number.trim() : ""
    const dateStart = typeof row.dateStart === "string" ? row.dateStart.trim() : ""
    const dateEnd = typeof row.dateEnd === "string" && row.dateEnd.trim() ? row.dateEnd.trim() : null
    if (!number || !dateStart) {
      return { ok: false, status: 422, error: "INVALID_CONTRACT" }
    }
    contract = { number, dateStart, dateEnd }
  }

  if ((premiseId || contract) && role !== "TENANT") {
    return { ok: false, status: 422, error: "BINDING_TENANT_ONLY" }
  }
  if (contract && !premiseId) {
    return { ok: false, status: 422, error: "CONTRACT_NEEDS_PREMISE" }
  }

  if ("sendInvite" in body && typeof body.sendInvite !== "boolean") {
    return { ok: false, status: 422, error: "INVALID_SEND_INVITE" }
  }
  const sendInvite = body.sendInvite === true

  return {
    ok: true,
    value: {
      firstName: typeof body.firstName === "string" ? body.firstName : undefined,
      lastName: typeof body.lastName === "string" ? body.lastName : undefined,
      name: typeof body.name === "string" ? body.name : undefined,
      email,
      phone,
      role,
      password,
      premiseId,
      contract,
      ...(sendInvite ? { sendInvite: true } : {}),
    },
  }
}

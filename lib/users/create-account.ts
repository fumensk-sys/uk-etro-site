import { randomBytes } from "node:crypto"
import { hashPassword } from "@/lib/auth"
import {
  ForbiddenAccountManagementError,
  assertAdminAccountManager,
  isCreatableRole,
  type ProductionRole,
} from "@/lib/role-policy"
import type { writeSecurityAudit } from "@/lib/security/audit-log"

export const MIN_ACCOUNT_PASSWORD_LENGTH = 12

const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ"
const LOWER = "abcdefghijkmnopqrstuvwxyz"
const DIGITS = "23456789"
const SYMBOLS = "!@#$%-_"
const ALL_CHARS = UPPER + LOWER + DIGITS + SYMBOLS

export function isValidAccountEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

/** Криптостойкий временный пароль без неоднозначных символов (0/O, 1/l/I), не короче 12 символов. */
export function generateTemporaryPassword(length = 16): string {
  const size = Math.max(MIN_ACCOUNT_PASSWORD_LENGTH, Math.min(length, 64))
  const pick = (alphabet: string, byte: number) => alphabet[byte % alphabet.length]!
  const bytes = randomBytes(size + 8)
  const chars = [
    pick(UPPER, bytes[0]!),
    pick(LOWER, bytes[1]!),
    pick(DIGITS, bytes[2]!),
    pick(SYMBOLS, bytes[3]!),
  ]
  for (let index = chars.length; index < size; index += 1) {
    chars.push(pick(ALL_CHARS, bytes[index]!))
  }
  // Перемешивание Фишера–Йейтса, чтобы гарантированные классы символов не стояли в начале.
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swap = bytes[size + (index % 8)]! % (index + 1)
    const tmp = chars[index]!
    chars[index] = chars[swap]!
    chars[swap] = tmp
  }
  return chars.join("")
}

/** Разделение имени контактного лица или названия организации без английских подстановок. */
export function splitContactName(raw: string): { firstName: string; lastName: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { firstName: "", lastName: "" }
  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (parts.length === 1) return { firstName: parts[0]!, lastName: "" }
  return { firstName: parts[0]!, lastName: parts.slice(1).join(" ") }
}

export type CreatedAccountRecord = {
  id: string
  email: string
  firstName: string
  lastName: string
  phone: string
  role: string
  companyName?: string
  inn?: string
  kpp?: string
  legalAddress?: string
  isActive: boolean
  createdAt: Date
}

export type CreateManagedAccountDeps<T extends CreatedAccountRecord = CreatedAccountRecord> = {
  findUserByEmail: (email: string) => Promise<{ id: string } | null>
  createUser: (input: {
    email: string
    firstName: string
    lastName: string
    phone: string
    role: ProductionRole
    passwordHash: string
    isActive: boolean
    companyName?: string
    inn?: string
    kpp?: string
    legalAddress?: string
  }) => Promise<T>
  writeSecurityAudit: typeof writeSecurityAudit
  hashPassword?: typeof hashPassword
}

export type CreateManagedAccountInput = {
  email: string
  firstName: string
  lastName: string
  phone: string
  role: string
  password: string
  companyName?: string
  inn?: string
  kpp?: string
  legalAddress?: string
  /** Для /api/users телефон и фамилия обязательны; для быстрого создания TENANT из карточки контрагента могут быть пустыми. */
  requirePhoneAndLastName?: boolean
}

export type CreateManagedAccountResult<T extends CreatedAccountRecord = CreatedAccountRecord> =
  | { ok: true; user: T }
  | { ok: false; status: 400 | 403 | 409; code: string; error: string }

/**
 * Единая доменная логика создания учётной записи (переиспользуется в POST /api/users
 * и при создании учётной записи арендатора из диалога публикации письма).
 */
export async function createManagedUserAccount<T extends CreatedAccountRecord>(
  actor: { id: string; role: string } | null,
  input: CreateManagedAccountInput,
  deps: CreateManagedAccountDeps<T>,
): Promise<CreateManagedAccountResult<T>> {
  try {
    assertAdminAccountManager(actor)
  } catch (error) {
    if (error instanceof ForbiddenAccountManagementError) {
      return { ok: false, status: 403, code: "FORBIDDEN", error: "Доступ запрещён." }
    }
    throw error
  }

  const email = input.email.trim().toLowerCase()
  const firstName = input.firstName.trim()
  const lastName = input.lastName.trim()
  const phone = input.phone.trim()
  const requireAll = input.requirePhoneAndLastName !== false

  if (!isValidAccountEmail(email) || firstName.length < 1 || (requireAll && (!phone || lastName.length < 1))) {
    return {
      ok: false,
      status: 400,
      code: "VALIDATION_ERROR",
      error: requireAll
        ? "Требуются корректные электронная почта, имя, фамилия и телефон."
        : "Укажите корректную электронную почту и имя контактного лица или название организации.",
    }
  }
  if (!isCreatableRole(input.role)) {
    return { ok: false, status: 400, code: "INVALID_ROLE", error: "Недопустимая роль." }
  }
  if (input.password.length < MIN_ACCOUNT_PASSWORD_LENGTH) {
    return {
      ok: false,
      status: 400,
      code: "PASSWORD_TOO_SHORT",
      error: `Пароль должен содержать не менее ${MIN_ACCOUNT_PASSWORD_LENGTH} символов.`,
    }
  }
  if (await deps.findUserByEmail(email)) {
    return {
      ok: false,
      status: 409,
      code: "EMAIL_TAKEN",
      error: "Пользователь с такой электронной почтой уже существует.",
    }
  }

  const hash = deps.hashPassword ?? hashPassword
  const passwordHash = await hash(input.password)
  const created = await deps.createUser({
    email,
    firstName,
    lastName,
    phone,
    role: input.role,
    passwordHash,
    isActive: true,
    companyName: input.companyName,
    inn: input.inn,
    kpp: input.kpp,
    legalAddress: input.legalAddress,
  })

  await deps.writeSecurityAudit({
    type: "USER_CREATED",
    success: true,
    userId: created.id,
    normalizedEmail: email,
  })

  return { ok: true, user: created }
}

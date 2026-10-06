import type { User, UserRole } from "@prisma/client"

export type SerializedUser = {
  id: string
  email: string
  firstName: string
  lastName: string
  name: string
  phone: string
  role: UserRole
  companyName: string
  inn: string
  kpp: string
  legalAddress: string
  isActive: boolean
  createdAt: string
  premiseId: string | null
  departmentId: string | null
}

// ИНН: 10 цифр (юрлицо) или 12 (ИП/физлицо). Пустая строка допустима (необязательно).
export function isValidInn(inn: string): boolean {
  const trimmed = inn.trim()
  return trimmed === "" || /^(\d{10}|\d{12})$/.test(trimmed)
}

export function splitFullName(name: string) {
  const trimmed = name.trim()
  if (!trimmed) {
    return { firstName: "New", lastName: "User" }
  }

  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (parts.length === 1) {
    return { firstName: parts[0], lastName: "User" }
  }

  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  }
}

export function serializeUser(
  user: Pick<
    User,
    | "id"
    | "email"
    | "firstName"
    | "lastName"
    | "phone"
    | "role"
    | "companyName"
    | "inn"
    | "kpp"
    | "legalAddress"
    | "isActive"
    | "createdAt"
  > & { premiseId?: string | null; departmentId?: string | null },
): SerializedUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    name: `${user.firstName} ${user.lastName}`.trim(),
    phone: user.phone,
    role: user.role,
    companyName: user.companyName,
    inn: user.inn,
    kpp: user.kpp,
    legalAddress: user.legalAddress,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
    premiseId: user.premiseId ?? null,
    departmentId: user.departmentId ?? null,
  }
}

/** Поля реквизитов для select в запросах Prisma (DRY). */
export const userRequisiteSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  phone: true,
  role: true,
  companyName: true,
  inn: true,
  kpp: true,
  legalAddress: true,
  isActive: true,
  createdAt: true,
  departmentId: true,
} as const

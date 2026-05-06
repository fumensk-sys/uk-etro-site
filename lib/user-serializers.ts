import type { User, UserRole } from "@prisma/client"

export type SerializedUser = {
  id: string
  email: string
  firstName: string
  lastName: string
  name: string
  phone: string
  role: UserRole
  isActive: boolean
  createdAt: string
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

export function serializeUser(user: Pick<User, "id" | "email" | "firstName" | "lastName" | "phone" | "role" | "isActive" | "createdAt">): SerializedUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    name: `${user.firstName} ${user.lastName}`.trim(),
    phone: user.phone,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
  }
}

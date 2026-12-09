/**
 * Создание учётной записи арендатора (TENANT) для контрагента 1С прямо из диалога публикации письма.
 *
 * Права: строго ADMIN (повторная проверка в createWithAuth и createManagedUserAccount).
 * Переиспользует единую доменную логику создания пользователя (lib/users/create-account.ts)
 * и существующий контур приглашений / сброса пароля через EmailOutbox (lib/auth/password-reset-service.ts).
 */
import type { PrismaClient, UserRole } from "@prisma/client"
import { z } from "zod"
import { ApiError } from "@/lib/api/errors"
import { parseJson } from "@/lib/api/validation"
import { createWithAuth, type AuthDeps } from "@/lib/api/with-auth"
import { audit } from "@/lib/audit/log"
import { hashPassword } from "@/lib/auth"
import { sendTenantAccountInvite, type AccountInviteResult } from "@/lib/auth/password-reset-service"
import { prisma } from "@/lib/prisma"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import { getClientAddress } from "@/lib/security/request-security"
import { serializeUser, userRequisiteSelect } from "@/lib/user-serializers"
import {
  MIN_ACCOUNT_PASSWORD_LENGTH,
  createManagedUserAccount,
  generateTemporaryPassword,
  splitContactName,
} from "@/lib/users/create-account"

const createTenantAccountSchema = z
  .object({
    email: z.string().trim().min(3, "Укажите электронную почту.").max(254),
    contactName: z.string().trim().min(1, "Укажите имя контактного лица или название организации.").max(200),
    phone: z.string().trim().max(40).optional(),
    passwordMode: z.enum(["generate", "manual"]).default("generate"),
    password: z.string().max(128).optional(),
    sendInvite: z.boolean().default(false),
  })
  .strict()

export type CreateCounterpartyTenantAccountInput = z.infer<typeof createTenantAccountSchema>

export type CounterpartyTenantAccountDeps = {
  db: PrismaClient
  hashPassword?: typeof hashPassword
  writeSecurityAudit?: typeof writeSecurityAudit
  audit?: typeof audit
  generatePassword?: () => string
  sendInvite?: (input: { userId: string; email: string; organizationName: string }) => Promise<AccountInviteResult>
}

export type CreateCounterpartyTenantAccountResponse = {
  user: ReturnType<typeof serializeUser>
  counterparty: {
    id: string
    portalUserId: string
    hasActivePortalAccount: true
    portalAccountEmail: string
  }
  temporaryPassword: string | null
  inviteStatus: AccountInviteResult | "skipped"
}

export async function createCounterpartyTenantAccount(
  actor: { id: string; role: string } | null,
  counterpartyId: string,
  input: CreateCounterpartyTenantAccountInput,
  deps: CounterpartyTenantAccountDeps,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<CreateCounterpartyTenantAccountResponse> {
  if (!actor || actor.role !== "ADMIN") {
    throw new ApiError(403, "FORBIDDEN", "Учётную запись арендатора может создать только администратор.")
  }

  const counterparty = await deps.db.counterparty.findUnique({
    where: { id: counterpartyId },
    select: {
      id: true,
      name: true,
      inn: true,
      kpp: true,
      legalAddress: true,
      phones: true,
      portalUserId: true,
      portalUser: { select: { id: true, email: true, isActive: true, role: true } },
    },
  })
  if (!counterparty) {
    throw new ApiError(404, "NOT_FOUND", "Контрагент не найден.")
  }
  if (
    counterparty.portalUserId &&
    counterparty.portalUser?.isActive &&
    counterparty.portalUser?.role === "TENANT"
  ) {
    throw new ApiError(409, "ALREADY_HAS_PORTAL_ACCOUNT", "У контрагента уже есть активная учётная запись арендатора.")
  }

  const password =
    input.passwordMode === "generate"
      ? (deps.generatePassword ?? generateTemporaryPassword)()
      : (input.password ?? "")
  if (input.passwordMode === "manual" && password.length < MIN_ACCOUNT_PASSWORD_LENGTH) {
    throw new ApiError(
      400,
      "PASSWORD_TOO_SHORT",
      `Пароль должен содержать не менее ${MIN_ACCOUNT_PASSWORD_LENGTH} символов.`,
    )
  }

  const { firstName, lastName } = splitContactName(input.contactName)
  const phone = input.phone?.trim() || counterparty.phones[0]?.trim() || ""
  const writeSecAudit = deps.writeSecurityAudit ?? writeSecurityAudit
  const writeBizAudit = deps.audit ?? audit

  const created = await deps.db.$transaction(async (tx) => {
    const result = await createManagedUserAccount(
      actor,
      {
        email: input.email,
        firstName,
        lastName,
        phone,
        role: "TENANT",
        password,
        companyName: counterparty.name,
        inn: counterparty.inn ?? "",
        kpp: counterparty.kpp ?? "",
        legalAddress: counterparty.legalAddress ?? "",
        requirePhoneAndLastName: false,
      },
      {
        findUserByEmail: (email) => tx.user.findUnique({ where: { email }, select: { id: true } }),
        createUser: (data) =>
          tx.user.create({
            data: {
              email: data.email,
              firstName: data.firstName,
              lastName: data.lastName,
              phone: data.phone,
              role: data.role as UserRole,
              password: data.passwordHash,
              isActive: data.isActive,
              companyName: data.companyName ?? "",
              inn: data.inn ?? "",
              kpp: data.kpp ?? "",
              legalAddress: data.legalAddress ?? "",
            },
            select: userRequisiteSelect,
          }),
        writeSecurityAudit: writeSecAudit,
        hashPassword: deps.hashPassword ?? hashPassword,
      },
    )

    if (!result.ok) {
      throw new ApiError(result.status, result.code, result.error)
    }

    await tx.counterparty.update({
      where: { id: counterparty.id },
      data: { portalUserId: result.user.id },
    })

    // В аудит пишем только факт создания и привязки — пароль в журнал никогда не попадает.
    await writeBizAudit(
      {
        actorId: actor.id,
        action: "counterparty.tenantAccount.create",
        entity: "Counterparty",
        entityId: counterparty.id,
        before: { portalUserId: counterparty.portalUserId },
        after: {
          portalUserId: result.user.id,
          email: result.user.email,
          passwordMode: input.passwordMode,
          sendInvite: input.sendInvite,
        },
        meta,
      },
      tx,
    )

    return result.user
  })

  let inviteStatus: AccountInviteResult | "skipped" = "skipped"
  if (input.sendInvite) {
    try {
      inviteStatus = await (deps.sendInvite ?? sendTenantAccountInvite)({
        userId: created.id,
        email: created.email,
        organizationName: counterparty.name,
      })
    } catch {
      inviteStatus = "failed"
    }
  }

  return {
    user: serializeUser({
      ...created,
      role: created.role as UserRole,
      companyName: created.companyName ?? "",
      inn: created.inn ?? "",
      kpp: created.kpp ?? "",
      legalAddress: created.legalAddress ?? "",
      createdAt: created.createdAt ?? new Date(0),
      premiseId: null,
    }),
    counterparty: {
      id: counterparty.id,
      portalUserId: created.id,
      hasActivePortalAccount: true,
      portalAccountEmail: created.email,
    },
    temporaryPassword: input.passwordMode === "generate" ? password : null,
    inviteStatus,
  }
}

export type TenantAccountRouteDeps = AuthDeps & {
  client?: PrismaClient
  hashPassword?: typeof hashPassword
  writeSecurityAudit?: typeof writeSecurityAudit
  audit?: typeof audit
  generatePassword?: () => string
  sendInvite?: CounterpartyTenantAccountDeps["sendInvite"]
}

export function createCounterpartyTenantAccountRoute(deps: TenantAccountRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  return withAuth<{ id: string }>(
    async ({ request, actor, params }) => {
      const body = await parseJson(request, createTenantAccountSchema)
      const result = await createCounterpartyTenantAccount(
        actor,
        params.id,
        body,
        {
          db: deps.client ?? prisma,
          hashPassword: deps.hashPassword,
          writeSecurityAudit: deps.writeSecurityAudit,
          audit: deps.audit,
          generatePassword: deps.generatePassword,
          sendInvite: deps.sendInvite,
        },
        { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
      )
      return Response.json(result, { status: 201, headers: { "Cache-Control": "no-store" } })
    },
    { roles: ["ADMIN"] },
  )
}

export const POST = createCounterpartyTenantAccountRoute()

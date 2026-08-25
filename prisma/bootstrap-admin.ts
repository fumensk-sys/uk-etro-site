import { PrismaClient } from "@prisma/client"
import { hashPassword } from "../lib/auth"
import { readBootstrapAdminConfig, type BootstrapAdminConfig } from "../lib/bootstrap-config"

export type BootstrapUserRecord = {
  id: string
  email: string
  role: string
  isActive: boolean
  password: string
}

export function createBootstrapAdmin(deps: {
  findUserByEmail: (email: string) => Promise<BootstrapUserRecord | null>
  hashPassword: (password: string) => Promise<string>
  runInTransaction: (
    work: (tx: {
      createUser: (input: {
        email: string
        firstName: string
        lastName: string
        phone: string
        passwordHash: string
      }) => Promise<BootstrapUserRecord>
      writeSecurityAudit: (event: {
        type: "USER_CREATED"
        success: true
        userId: string
        normalizedEmail: string
      }) => Promise<void>
    }) => Promise<void>,
  ) => Promise<void>
}) {
  return async function bootstrapAdmin(config: BootstrapAdminConfig) {
    const existing = await deps.findUserByEmail(config.email)
    if (existing) {
      const safe =
        existing.isActive &&
        existing.role === "ADMIN" &&
        existing.password.startsWith("$2")
      if (!safe) {
        throw new Error("BOOTSTRAP_ADMIN_CONFLICT")
      }
      return { created: false, userId: existing.id }
    }

    const passwordHash = await deps.hashPassword(config.password)
    let createdId = ""
    await deps.runInTransaction(async (tx) => {
      const user = await tx.createUser({
        email: config.email,
        firstName: config.firstName,
        lastName: config.lastName,
        phone: config.phone,
        passwordHash,
      })
      createdId = user.id
      await tx.writeSecurityAudit({
        type: "USER_CREATED",
        success: true,
        userId: user.id,
        normalizedEmail: config.email,
      })
    })
    return { created: true, userId: createdId }
  }
}

async function main() {
  const config = readBootstrapAdminConfig(process.env)
  const prisma = new PrismaClient()
  const bootstrap = createBootstrapAdmin({
    findUserByEmail: async (email) =>
      prisma.user.findUnique({
        where: { email },
        select: { id: true, email: true, role: true, isActive: true, password: true },
      }),
    hashPassword,
    async runInTransaction(work) {
      await prisma.$transaction(async (tx) => {
        await work({
          async createUser(input) {
            return tx.user.create({
              data: {
                email: input.email,
                firstName: input.firstName,
                lastName: input.lastName,
                phone: input.phone,
                password: input.passwordHash,
                role: "ADMIN",
                isActive: true,
              },
              select: { id: true, email: true, role: true, isActive: true, password: true },
            })
          },
          async writeSecurityAudit(event) {
            await tx.securityAuditEvent.create({
              data: {
                type: event.type,
                success: event.success,
                userId: event.userId,
                normalizedEmail: event.normalizedEmail,
              },
            })
          },
        })
      })
    },
  })

  try {
    await bootstrap(config)
  } finally {
    await prisma.$disconnect()
  }
}

if (require.main === module) {
  main().catch((error) => {
    if (error instanceof Error && error.message.startsWith("BOOTSTRAP_ADMIN_")) {
      console.error(error.message)
    } else {
      console.error("Administrator bootstrap failed")
    }
    process.exitCode = 1
  })
}

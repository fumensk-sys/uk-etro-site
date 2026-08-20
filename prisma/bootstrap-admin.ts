import { PrismaClient } from "@prisma/client"
import { hashPassword } from "../lib/auth"
import { readBootstrapAdminConfig } from "../lib/bootstrap-config"

async function main() {
  const { email, password, firstName, lastName, phone } = readBootstrapAdminConfig(process.env)
  const prisma = new PrismaClient()

  try {
    await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        email,
        password: await hashPassword(password),
        firstName,
        lastName,
        phone,
        role: "ADMIN",
        isActive: true,
      },
    })
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error) => {
  if (error instanceof Error && error.message.startsWith("BOOTSTRAP_ADMIN_")) {
    console.error(error.message)
  } else {
    console.error("Administrator bootstrap failed")
  }
  process.exitCode = 1
})

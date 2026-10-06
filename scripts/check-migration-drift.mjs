// Проверяет, что prisma/schema.prisma совпадает с базой после `prisma migrate deploy`.
// В CI база свежая, поэтому расхождение означает изменение схемы без миграции.
import { spawnSync } from "node:child_process"

if (!process.env.DATABASE_URL) {
  try {
    process.loadEnvFile(".env")
  } catch {
    // .env нет — значит DATABASE_URL должен прийти из окружения (CI).
  }
}

const databaseUrl = process.env.DATABASE_URL?.trim()
if (!databaseUrl) {
  console.error("DATABASE_URL не задан: для проверки нужна база, к которой применены миграции.")
  process.exit(1)
}

const result = spawnSync(
  "npx",
  [
    "prisma",
    "migrate",
    "diff",
    "--from-url",
    databaseUrl,
    "--to-schema-datamodel",
    "prisma/schema.prisma",
    "--script",
    "--exit-code",
  ],
  { encoding: "utf8", shell: process.platform === "win32" },
)

if (result.status === 0) {
  console.log("Схема Prisma совпадает с миграциями.")
  process.exit(0)
}

if (result.status === 2) {
  console.error("prisma/schema.prisma расходится с миграциями. Недостающий SQL:")
  console.error(result.stdout)
  console.error("Создайте миграцию: npx prisma migrate dev --name <модуль>_<slug>")
  process.exit(1)
}

console.error(result.stderr || result.stdout)
process.exit(result.status ?? 1)

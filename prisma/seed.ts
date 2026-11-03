// Демо-данные для локального стенда и тестовых баз (контракт платформы, раздел 10).
// В production запуск запрещён (HANDOVER.md): скрипт отказывается работать при NODE_ENV=production
// и с базой, имя которой не оканчивается на _dev, _test, _ci или _e2e.
//
//   SEED_DEMO_PASSWORD='пароль-не-короче-12' npm run db:seed
//
// Повторный запуск ничего не дублирует: записи ищутся по email, названию, номеру.
import { PrismaClient, type RequestStatus, type UserRole } from "@prisma/client"
import { hashPassword } from "../lib/auth"

const ALLOWED_DB_SUFFIXES = ["_dev", "_test", "_ci", "_e2e"]

export function assertSeedAllowed(env: Record<string, string | undefined>): { password: string; database: string } {
  if (env.NODE_ENV === "production") {
    throw new Error("Сид запрещён при NODE_ENV=production.")
  }
  const url = env.DATABASE_URL ?? ""
  let database = ""
  try {
    database = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""))
  } catch {
    throw new Error("DATABASE_URL не задан или некорректен.")
  }
  if (!ALLOWED_DB_SUFFIXES.some((suffix) => database.endsWith(suffix))) {
    throw new Error(`Сид разрешён только для баз ${ALLOWED_DB_SUFFIXES.join(", ")}; получена «${database}».`)
  }
  const password = env.SEED_DEMO_PASSWORD ?? ""
  if (password.length < 12) {
    throw new Error("Задайте SEED_DEMO_PASSWORD не короче 12 символов.")
  }
  return { password, database }
}

type DemoUser = { key: string; email: string; firstName: string; lastName: string; role: UserRole; companyName?: string }

const USERS: DemoUser[] = [
  { key: "admin", email: "admin@demo.uketro.test", firstName: "Анна", lastName: "Администратор", role: "ADMIN" },
  { key: "head", email: "head@demo.uketro.test", firstName: "Павел", lastName: "Руководитель", role: "DEPT_HEAD" },
  { key: "deputy", email: "deputy@demo.uketro.test", firstName: "Ольга", lastName: "Замещающая", role: "EMPLOYEE" },
  { key: "contracts", email: "contracts@demo.uketro.test", firstName: "Елена", lastName: "Договорная", role: "CONTRACT_OFFICER" },
  { key: "master", email: "master@demo.uketro.test", firstName: "Иван", lastName: "Мастер", role: "EMPLOYEE" },
  { key: "electric", email: "electric@demo.uketro.test", firstName: "Сергей", lastName: "Электрик", role: "EMPLOYEE" },
  { key: "tenant1", email: "tenant1@demo.uketro.test", firstName: "Мария", lastName: "Арендатор", role: "TENANT", companyName: "ООО «Демо-Ритейл»" },
  { key: "tenant2", email: "tenant2@demo.uketro.test", firstName: "Дмитрий", lastName: "Арендатор", role: "TENANT", companyName: "ИП Демонстрационный" },
]

const REQUESTS: Array<{ subject: string; status: RequestStatus; premise: string; author: string; assignee?: string; type: string }> = [
  { subject: "Демо: не работает освещение в коридоре", status: "NEW", premise: "101", author: "tenant1", type: "electrical" },
  { subject: "Демо: течёт кран в санузле", status: "IN_PROGRESS", premise: "101", author: "tenant1", assignee: "master", type: "plumbing" },
  { subject: "Демо: уточнить время доступа в помещение", status: "CLARIFICATION", premise: "202", author: "tenant2", assignee: "electric", type: "other" },
  { subject: "Демо: заменить лампы на складе", status: "DONE", premise: "202", author: "tenant2", assignee: "electric", type: "electrical" },
  { subject: "Демо: заявка не по договору", status: "REJECTED", premise: "101", author: "tenant1", type: "other" },
]

export async function seed(prisma: PrismaClient, password: string) {
  const passwordHash = await hashPassword(password)
  const ids: Record<string, string> = {}

  for (const user of USERS) {
    const row = await prisma.user.upsert({
      where: { email: user.email },
      update: { role: user.role, isActive: true },
      create: {
        email: user.email,
        password: passwordHash,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: "+70000000000",
        role: user.role,
        companyName: user.companyName ?? "",
      },
      select: { id: true },
    })
    ids[user.key] = row.id
  }

  const departments = [
    { name: "Эксплуатация (демо)", kind: "MAINTENANCE" as const, headId: ids.head, deputyId: ids.deputy, members: ["head", "deputy", "master", "electric"] },
    { name: "Договорной отдел (демо)", kind: "CONTRACTS" as const, headId: null, deputyId: null, members: ["contracts"] },
  ]
  const departmentIds: Record<string, string> = {}
  for (const department of departments) {
    const row = await prisma.department.upsert({
      where: { name: department.name },
      update: { kind: department.kind, headId: department.headId, deputyId: department.deputyId, isActive: true },
      create: { name: department.name, kind: department.kind, headId: department.headId, deputyId: department.deputyId },
      select: { id: true },
    })
    departmentIds[department.kind] = row.id
    await prisma.user.updateMany({
      where: { id: { in: department.members.map((key) => ids[key]) } },
      data: { departmentId: row.id },
    })
  }

  const buildingName = "Демо-бизнес-центр"
  const building =
    (await prisma.building.findFirst({ where: { name: buildingName }, select: { id: true } })) ??
    (await prisma.building.create({
      data: { name: buildingName, address: "г. Новосибирск, ул. Демонстрационная, 1", totalArea: 1200, floors: 3 },
      select: { id: true },
    }))

  const premises = [
    { number: "101", floor: 1, area: 54.5, tenant: "tenant1" },
    { number: "202", floor: 2, area: 120, tenant: "tenant2" },
    { number: "301", floor: 3, area: 75, tenant: null },
  ]
  const premiseIds: Record<string, string> = {}
  for (const premise of premises) {
    const tenantId = premise.tenant ? ids[premise.tenant] : null
    const row = await prisma.premise.upsert({
      where: { buildingId_number: { buildingId: building.id, number: premise.number } },
      update: { tenantId, status: tenantId ? "OCCUPIED" : "FREE" },
      create: {
        buildingId: building.id,
        number: premise.number,
        title: `Помещение ${premise.number}`,
        floor: premise.floor,
        area: premise.area,
        monthlyRent: 0,
        status: tenantId ? "OCCUPIED" : "FREE",
        tenantId,
      },
      select: { id: true },
    })
    premiseIds[premise.number] = row.id
    if (tenantId) {
      await prisma.contract.upsert({
        where: { source_contractNumber: { source: "manual", contractNumber: `ДЕМО-${premise.number}` } },
        update: { premiseId: row.id, tenantId, status: "ACTIVE" },
        create: {
          contractNumber: `ДЕМО-${premise.number}`,
          premiseId: row.id,
          tenantId,
          startDate: new Date("2026-01-01T00:00:00Z"),
          monthlyRent: 0,
          status: "ACTIVE",
        },
      })
    }
  }

  const now = new Date()
  for (const request of REQUESTS) {
    const premiseId = premiseIds[request.premise]
    const existing = await prisma.request.findFirst({ where: { subject: request.subject, premiseId }, select: { id: true } })
    if (existing) continue
    await prisma.request.create({
      data: {
        subject: request.subject,
        description: "Демонстрационная заявка для локального стенда.",
        type: request.type,
        priority: "MEDIUM",
        status: request.status,
        premiseId,
        authorId: ids[request.author],
        assignedToId: request.assignee ? ids[request.assignee] : null,
        departmentId: departmentIds.MAINTENANCE,
        slaDeadline: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        completedAt: request.status === "DONE" ? now : null,
      },
    })
  }

  return { users: USERS.length, departments: departments.length, premises: premises.length, requests: REQUESTS.length }
}

async function main() {
  const { password, database } = assertSeedAllowed(process.env)
  const prisma = new PrismaClient()
  try {
    const counts = await seed(prisma, password)
    console.log(`Демо-данные в базе «${database}»: ${JSON.stringify(counts)}. Логины — *@demo.uketro.test.`)
  } finally {
    await prisma.$disconnect()
  }
}

if (process.argv[1]?.endsWith("seed.ts")) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}

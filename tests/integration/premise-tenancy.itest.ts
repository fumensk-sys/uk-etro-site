import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import { releaseTenantPremises, setPremiseTenant } from "../../lib/premises/tenancy"

// Карточка арендатора A отвязывает его помещения, а другой администратор в это же время передаёт
// одно из них арендатору B («Объекты» или карточка B). Отвязка не должна снять привязку B:
// в Этапе 1 это гарантировал updateMany по tenantId, теперь — повторная проверка под FOR UPDATE.
const prisma = new PrismaClient()
const tag = `itest-tenancy-${Date.now()}`
let tenantA = ""
let tenantB = ""
let buildingId = ""
let premiseId = ""

async function waitUntil(check: () => Promise<boolean>, what: string) {
  const deadline = Date.now() + 10_000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`не дождались: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

before(async () => {
  const user = (suffix: string) =>
    prisma.user.create({
      data: { email: `${tag}-${suffix}@itest.local`, password: "x", firstName: "Тест", lastName: suffix, phone: "+70000000000", role: "TENANT" },
    })
  tenantA = (await user("a")).id
  tenantB = (await user("b")).id
  buildingId = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })).id
  premiseId = (
    await prisma.premise.create({
      data: { buildingId, number: "1", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: tenantA },
    })
  ).id
})

after(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: premiseId } })
  await prisma.premise.deleteMany({ where: { buildingId } })
  await prisma.building.deleteMany({ where: { id: buildingId } })
  await prisma.user.deleteMany({ where: { id: { in: [tenantA, tenantB] } } })
  await prisma.$disconnect()
})

test("releasing tenant A keeps a premise handed to tenant B while A's release waited for the row", async () => {
  let letGo!: () => void
  const held = new Promise<void>((resolve) => (letGo = resolve))
  let reportPid!: (pid: number) => void
  const holderPid = new Promise<number>((resolve) => (reportPid = resolve))

  const bindB = prisma.$transaction(
    async (tx) => {
      await setPremiseTenant(tx, premiseId, tenantB, null)
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
      reportPid(pid)
      await held
    },
    { timeout: 20_000 },
  )
  const pid = await holderPid
  const releaseA = prisma.$transaction((tx) => releaseTenantPremises(tx, tenantA, null, null), { timeout: 20_000 })
  await waitUntil(async () => {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`
    return waiting > 0
  }, "отвязка A ждёт строку помещения")
  letGo()
  await Promise.all([bindB, releaseA])

  const premise = await prisma.premise.findUniqueOrThrow({ where: { id: premiseId }, select: { tenantId: true, status: true } })
  assert.deepEqual(premise, { tenantId: tenantB, status: "OCCUPIED" })
})

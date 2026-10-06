import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import { updateUserInTransaction } from "../../lib/users/user-item-route"

// Смена роли, подразделения и помещения пишется вместе с AuditLog одной транзакцией.
const prisma = new PrismaClient()
const tag = `itest-${Date.now()}`
let userId = ""
let departmentId = ""
let premiseId = ""
let buildingId = ""

before(async () => {
  const department = await prisma.department.create({ data: { name: `Отдел ${tag}`, kind: "OTHER" } })
  departmentId = department.id
  const user = await prisma.user.create({
    data: { email: `${tag}@itest.local`, password: "x", firstName: "Тест", lastName: "Сотрудник", phone: "+70000000000", role: "EMPLOYEE" },
  })
  userId = user.id
  const building = await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })
  buildingId = building.id
  const premise = await prisma.premise.create({
    data: { buildingId, number: "1", floor: 1, area: 1, monthlyRent: 0, status: "FREE" },
  })
  premiseId = premise.id
})

after(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: userId } })
  await prisma.premise.deleteMany({ where: { buildingId } })
  await prisma.building.deleteMany({ where: { id: buildingId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.department.deleteMany({ where: { id: departmentId } })
  await prisma.$disconnect()
})

test("failing journal write rolls back role and department", async () => {
  await assert.rejects(
    updateUserInTransaction(prisma, userId, { role: "DEPT_HEAD", departmentId }, () => {
      throw new Error("audit write failed")
    }),
    /audit write failed/,
  )
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
  assert.equal(user.role, "EMPLOYEE")
  assert.equal(user.departmentId, null)
  assert.equal(await prisma.auditLog.count({ where: { entityId: userId } }), 0)
})

test("journal entry with an invalid actor rolls back the change too", async () => {
  await assert.rejects(
    updateUserInTransaction(prisma, userId, { role: "DEPT_HEAD" }, () => ({
      actorId: "no-such-user",
      action: "user.roleChange",
      entity: "User",
      entityId: userId,
    })),
  )
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).role, "EMPLOYEE")
})

test("successful change and its journal entry are stored together", async () => {
  const updated = await updateUserInTransaction(prisma, userId, { role: "DEPT_HEAD", departmentId }, (row) => ({
    actorId: null,
    action: "user.roleChange",
    entity: "User",
    entityId: userId,
    before: { role: "EMPLOYEE", departmentId: null },
    after: { role: row.role, departmentId: row.departmentId ?? null },
  }))
  assert.equal(updated?.role, "DEPT_HEAD")
  const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: userId } })
  assert.equal(log.action, "user.roleChange")
  assert.deepEqual(log.after, { role: "DEPT_HEAD", departmentId })
})

test("premise binding is rolled back with a failing journal write", async () => {
  await prisma.user.update({ where: { id: userId }, data: { role: "TENANT", departmentId: null } })
  await assert.rejects(
    updateUserInTransaction(prisma, userId, { premiseId }, () => {
      throw new Error("audit write failed")
    }),
  )
  const premise = await prisma.premise.findUniqueOrThrow({ where: { id: premiseId } })
  assert.equal(premise.tenantId, null)
  assert.equal(premise.status, "FREE")
})

test("admin password reset writes the password column and bumps the session version", async () => {
  const before = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
  await updateUserInTransaction(prisma, userId, { newPassword: "new-password-123" })
  const after = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
  assert.notEqual(after.password, before.password)
  assert.match(after.password, /^\$2[aby]\$/)
  assert.equal(after.sessionVersion, before.sessionVersion + 1)
})

test("missing user returns null without writing anything", async () => {
  assert.equal(await updateUserInTransaction(prisma, "missing-user", { firstName: "X" }), null)
})

/**
 * Переход заявки → уведомление сквозь publishDomainEvent() и notify() на
 * PostgreSQL (контракт платформы 1.4, раздел 9). Сценарий новой итерации
 * плановой задачи (решение PM от 06.11): платформа создаёт заявку и назначает
 * её тому же исполнителю через transition("assign") от имени системы.
 * Исполнитель получает одно уведомление, повтор перехода с тем же ключом
 * второго не создаёт.
 */
import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import { setDomainEventHandler } from "../../lib/events/publish"
import { connectDomainEvents } from "../../lib/notifications/domain-events"
import { transition } from "../../lib/requests/state-machine"

process.env.UKETRO_FEATURE_NOTIFICATIONS = "true"
process.env.UKETRO_FEATURE_HELPDESK = "true"
process.env.UKETRO_FEATURE_DEPARTMENTS = "true"
process.env.APP_BASE_URL = "http://127.0.0.1:3000"

const prisma = new PrismaClient()
const tag = `ne-${Date.now()}`
const ids: Record<string, string> = {}
const requestIds: string[] = []
const deps = { db: prisma }
let previousHandler: ReturnType<typeof setDomainEventHandler> | null = null

async function newRequest() {
  const row = await prisma.request.create({
    data: {
      premiseId: ids.premise,
      authorId: ids.tenant,
      type: "other",
      priority: "MEDIUM",
      status: "NEW",
      subject: "Плановый обход",
      description: "—",
      slaDeadline: new Date(Date.now() + 3 * 86_400_000),
      departmentId: ids.dept,
    },
  })
  requestIds.push(row.id)
  return row.id
}

function notificationsFor(requestId: string) {
  return prisma.notification.findMany({
    where: { event: { entityType: "request", entityId: requestId } },
    select: { userId: true, eventType: true },
    orderBy: { createdAt: "asc" },
  })
}

before(async () => {
  ids.dept = (await prisma.department.create({ data: { name: `Отдел ${tag}`, kind: "MAINTENANCE" } })).id
  for (const [key, role] of [["admin", "ADMIN"], ["head", "DEPT_HEAD"], ["master", "EMPLOYEE"], ["tenant", "TENANT"]] as const) {
    ids[key] = (
      await prisma.user.create({
        data: {
          email: `${key}-${tag}@itest.local`,
          password: "x",
          firstName: key,
          lastName: "Т",
          phone: "+70000000000",
          role,
          departmentId: role === "TENANT" || role === "ADMIN" ? null : ids.dept,
        },
      })
    ).id
  }
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: ids.head } })
  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })).id
  ids.premise = (await prisma.premise.create({ data: { buildingId: ids.building, number: "1", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant } })).id
  previousHandler = connectDomainEvents()
})

after(async () => {
  if (previousHandler) setDomainEventHandler(previousHandler)
  const userIds = ["admin", "head", "master", "tenant"].map((key) => ids[key])
  await prisma.notification.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.notificationEvent.deleteMany({ where: { entityId: { in: requestIds } } })
  await prisma.request.deleteMany({ where: { premise: { buildingId: ids.building } } })
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: null } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.department.delete({ where: { id: ids.dept } })
  await prisma.$disconnect()
})

test("new iteration assigned by the system reaches the assignee once, a replay does not repeat it", async () => {
  const next = await newRequest()
  // «Система» — не исполнитель: автора перехода notify() не уведомляет.
  const system = { id: ids.admin, role: "ADMIN", departmentId: null }
  const options = { idempotencyKey: `next-iteration:${tag}` }

  const first = await transition(next, "assign", system, { assigneeId: ids.master }, options, deps)
  assert.equal(first.request.status, "ASSIGNED")
  const replay = await transition(next, "assign", system, { assigneeId: ids.master }, options, deps)
  assert.equal(replay.replayed, true)

  assert.deepEqual(await notificationsFor(next), [{ userId: ids.master, eventType: "request.assigned" }])
})

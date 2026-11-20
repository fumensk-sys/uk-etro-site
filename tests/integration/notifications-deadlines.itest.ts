/**
 * Эскалация непринятой заявки на журнале платформы (ТЗ 3.3.3): время
 * назначения — из `RequestEvent`, принятие снимает эскалацию.
 */
import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import type { DomainEvent, DomainEventOf } from "../../lib/notifications/events"
import { runDeadlineCheck } from "../../lib/notifications/deadlines/job"
import { createPrismaDeadlineSource } from "../../lib/notifications/deadlines/prisma-source"
import { DEFAULT_DEADLINE_SETTINGS } from "../../lib/notifications/deadlines/settings"
import type { NotifyResult } from "../../lib/notifications/service"
import { transition } from "../../lib/requests/state-machine"

process.env.UKETRO_FEATURE_HELPDESK = "true"
process.env.UKETRO_FEATURE_DEPARTMENTS = "true"
process.env.APP_BASE_URL = "http://127.0.0.1:3000"

const prisma = new PrismaClient()
const source = createPrismaDeadlineSource(prisma)
const tag = `dl-${Date.now()}`
const ids: Record<string, string> = {}
const actor = (key: string, role: string) => ({ id: ids[key], role, departmentId: ids.dept })
const at = (now: Date) => ({ db: prisma, publish: async () => {}, now: () => now })

// Понедельник 2 ноября 2026, 10:00 по Новосибирску — рабочее время.
const T0 = new Date("2026-11-02T03:00:00.000Z")
const minutes = (from: Date, value: number) => new Date(from.getTime() + value * 60_000)

async function newRequest() {
  const row = await prisma.request.create({
    data: {
      premiseId: ids.premise,
      authorId: ids.tenant,
      type: "other",
      priority: "MEDIUM",
      status: "NEW",
      subject: "Контроль непринятия",
      description: "—",
      // Срок далеко: заявка попадает в выборку только как непринятая.
      slaDeadline: minutes(T0, 7 * 24 * 60),
      departmentId: ids.dept,
    },
  })
  return row.id
}

async function tracked(requestId: string, now: Date) {
  const rows = await source.findTracked({ dueAfter: minutes(now, -24 * 60), dueBefore: minutes(now, 120), now })
  return rows.find((row) => row.id === requestId)
}

before(async () => {
  ids.dept = (await prisma.department.create({ data: { name: `Отдел ${tag}`, kind: "MAINTENANCE" } })).id
  for (const [key, role] of [["head", "DEPT_HEAD"], ["master", "EMPLOYEE"], ["other", "EMPLOYEE"], ["tenant", "TENANT"]] as const) {
    ids[key] = (
      await prisma.user.create({
        data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role, departmentId: role === "TENANT" ? null : ids.dept },
      })
    ).id
  }
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: ids.head } })
  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })).id
  ids.premise = (await prisma.premise.create({ data: { buildingId: ids.building, number: "1", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant } })).id
})

after(async () => {
  const userIds = ["head", "master", "other", "tenant"].map((key) => ids[key])
  await prisma.request.deleteMany({ where: { premise: { buildingId: ids.building } } })
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: null } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.department.delete({ where: { id: ids.dept } })
  await prisma.$disconnect()
})

test("assigned request is tracked by its last assignment in RequestEvent, accepted one is not", async () => {
  const id = await newRequest()
  assert.equal(await tracked(id, T0), undefined, "NEW без исполнителя и со сроком вне окна")

  await transition(id, "assign", actor("head", "DEPT_HEAD"), { assigneeId: ids.master }, {}, at(T0))
  assert.deepEqual(await tracked(id, minutes(T0, 5)), {
    id,
    status: "ASSIGNED",
    assigneeId: ids.master,
    departmentId: ids.dept,
    dueAt: minutes(T0, 7 * 24 * 60),
    assignedAt: T0,
    accepted: false,
  })

  // Переназначение запускает отсчёт заново.
  const T1 = minutes(T0, 30)
  await transition(id, "assign", actor("head", "DEPT_HEAD"), { assigneeId: ids.other }, {}, at(T1))
  const reassigned = await tracked(id, minutes(T1, 5))
  assert.equal(reassigned?.assigneeId, ids.other)
  assert.deepEqual(reassigned?.assignedAt, T1)

  await transition(id, "accept", actor("other", "EMPLOYEE"), {}, {}, at(minutes(T1, 10)))
  assert.equal(await tracked(id, minutes(T1, 15)), undefined, "принятая заявка со сроком вне окна")
})

test("deadline job escalates an unaccepted request once the working-minute threshold passes", async () => {
  const id = await newRequest()
  await transition(id, "assign", actor("head", "DEPT_HEAD"), { assigneeId: ids.master }, {}, at(T0))

  const sent: DomainEvent[] = []
  const deps = {
    source,
    notify: async (event: DomainEvent) => {
      sent.push(event)
      return { status: "created" } as NotifyResult
    },
    settings: () => DEFAULT_DEADLINE_SETTINGS,
  }
  const mine = () =>
    sent.filter((event): event is DomainEventOf<"request.unaccepted"> => event.type === "request.unaccepted" && event.requestId === id)

  await runDeadlineCheck(deps, minutes(T0, 30))
  assert.equal(mine().length, 0, "30 рабочих минут — рано")

  // Порог по протоколу настройки — 120 рабочих минут.
  await runDeadlineCheck(deps, minutes(T0, 119))
  assert.equal(mine().length, 0, "119 рабочих минут — рано")
  await runDeadlineCheck(deps, minutes(T0, 121))
  assert.deepEqual(
    mine().map((event) => ({ assigneeId: event.assigneeId, departmentId: event.departmentId, assignedAt: event.assignedAt })),
    [{ assigneeId: ids.master, departmentId: ids.dept, assignedAt: T0 }],
  )
  assert.match(String(mine()[0].idempotencyKey), new RegExp(`^request\\.unaccepted:${id}:${T0.toISOString()}$`))

  await transition(id, "accept", actor("master", "EMPLOYEE"), {}, {}, at(minutes(T0, 130)))
  sent.length = 0
  await runDeadlineCheck(deps, minutes(T0, 150))
  assert.equal(mine().length, 0, "после принятия эскалации нет")
})

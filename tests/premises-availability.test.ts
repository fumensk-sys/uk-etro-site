import assert from "node:assert/strict"
import test from "node:test"
import { isCatalogListed } from "../lib/catalog"
import { absoluteLink, isSafeInternalLink, notificationLink } from "../lib/notifications/links"
import { getStage1Surface } from "../lib/stage1-surface"
import { propertyStatusLabel } from "../lib/property-status"
import type { PrismaClient } from "@prisma/client"
import {
  autoOpenPreview,
  availabilityDecision,
  hasReadinessCycle,
  internalState,
  isListed,
  openChanges,
  parsePendingReminder,
  pendingReminderKey,
  publicAvailability,
  READINESS_CYCLE_RESET,
  reminderKey,
  tenantChangeData,
  type AvailabilityFields,
  type LeaseContract,
} from "../lib/premises/availability"
import { canHandleAvailability } from "../lib/premises/access"
import { availabilityPatchSchema, displayRuleSchema, readinessActionSchema } from "../lib/premises/availability-schemas"

// Сценарий 10 (ТЗ 3.7) на чистых функциях: правило показа, «Скоро освободится» с датой,
// решение задачи автопубликации и поведение каталога с выключенным флагом.

const TODAY = "2026-11-20"

function premise(overrides: Partial<AvailabilityFields & { isArchived: boolean }> = {}) {
  return {
    status: "OCCUPIED" as const,
    visibility: "AUTO" as const,
    plannedVacateAt: null,
    readyAt: null,
    autoPublish: false,
    isArchived: false,
    ...overrides,
  }
}

test("display rule: hidden never listed, manual lists only selected, free-only lists only free", () => {
  const cases: Array<[AvailabilityFields["status"], AvailabilityFields["visibility"], Record<string, boolean>]> = [
    ["FREE", "AUTO", { ALL: true, FREE_ONLY: true, MANUAL: false }],
    ["FREE", "SHOWN", { ALL: true, FREE_ONLY: true, MANUAL: true }],
    ["FREE", "HIDDEN", { ALL: false, FREE_ONLY: false, MANUAL: false }],
    ["OCCUPIED", "AUTO", { ALL: true, FREE_ONLY: false, MANUAL: false }],
    ["OCCUPIED", "SHOWN", { ALL: true, FREE_ONLY: false, MANUAL: true }],
    ["OCCUPIED", "HIDDEN", { ALL: false, FREE_ONLY: false, MANUAL: false }],
    ["MAINTENANCE", "AUTO", { ALL: true, FREE_ONLY: false, MANUAL: false }],
  ]
  for (const [status, visibility, expected] of cases) {
    for (const [rule, listed] of Object.entries(expected)) {
      assert.equal(isListed({ status, visibility }, rule as "ALL"), listed, `${status}/${visibility}/${rule}`)
    }
  }
})

test("public state: soon shows the confirmed ready date, else the planned date; past dates are not shown", () => {
  assert.deepEqual(publicAvailability(premise({ status: "FREE" }), TODAY), { status: "free", availableFrom: null })
  assert.deepEqual(publicAvailability(premise({ plannedVacateAt: "2026-12-01" }), TODAY), {
    status: "soon",
    availableFrom: "2026-12-01",
  })
  assert.deepEqual(publicAvailability(premise({ plannedVacateAt: "2026-12-01", readyAt: "2026-12-05" }), TODAY), {
    status: "soon",
    availableFrom: "2026-12-05",
  })
  assert.deepEqual(publicAvailability(premise({ plannedVacateAt: TODAY }), TODAY), { status: "soon", availableFrom: TODAY })
  assert.deepEqual(publicAvailability(premise({ plannedVacateAt: "2026-11-19" }), TODAY), { status: "occupied", availableFrom: null })
  assert.deepEqual(publicAvailability(premise({ status: "MAINTENANCE" }), TODAY), { status: "maintenance", availableFrom: null })
  assert.equal(internalState(premise({ status: "MAINTENANCE", readyAt: "2026-12-01" }), TODAY), "SOON")
  assert.equal(internalState(premise({ plannedVacateAt: "2026-11-01" }), TODAY), "OCCUPIED")
})

test("public label: «Скоро освободится» carries the date", () => {
  assert.equal(propertyStatusLabel({ status: "soon", availableFrom: "2026-12-01" }), "Освободится с 01.12.2026")
  assert.equal(propertyStatusLabel({ status: "soon", availableFrom: null }), "Скоро освободится")
  assert.equal(propertyStatusLabel({ status: "free" }), "Свободно")
})

test("auto-open: only a confirmed, reached ready date with permission and no lease on that date opens", () => {
  const ended: LeaseContract[] = [{ status: "ACTIVE", endDate: "2026-11-15" }]
  const ready = premise({ readyAt: "2026-11-20", autoPublish: true })
  assert.deepEqual(availabilityDecision(ready, ended, TODAY), { kind: "open", readyAt: "2026-11-20" })
  assert.deepEqual(availabilityDecision(ready, [{ status: "EXPIRED", endDate: null }], TODAY), { kind: "open", readyAt: "2026-11-20" })
  // Дата готовности ещё не наступила.
  assert.deepEqual(availabilityDecision({ ...ready, readyAt: "2026-11-21" }, ended, TODAY), { kind: "none" })
  // Аренда продлена: договор действует на дату готовности или бессрочный.
  for (const endDate of ["2026-11-20", "2027-01-31", null]) {
    assert.deepEqual(availabilityDecision(ready, [{ status: "ACTIVE", endDate }], TODAY), {
      kind: "remind",
      reason: "lease_extended",
      date: "2026-11-20",
    })
  }
  // Автопубликация не разрешена.
  assert.deepEqual(availabilityDecision({ ...ready, autoPublish: false }, ended, TODAY), {
    kind: "remind",
    reason: "publication_forbidden",
    date: "2026-11-20",
  })
  // Окончание договора само по себе не открывает: нет подтверждения после плановой даты.
  assert.deepEqual(availabilityDecision(premise({ plannedVacateAt: "2026-11-15", autoPublish: true }), ended, TODAY), {
    kind: "remind",
    reason: "not_confirmed",
    date: "2026-11-15",
  })
  assert.deepEqual(availabilityDecision(premise({ plannedVacateAt: "2026-11-25" }), [], TODAY), { kind: "none" })
  assert.deepEqual(availabilityDecision({ ...ready, isArchived: true }, [], TODAY), { kind: "none" })
  assert.deepEqual(availabilityDecision({ ...ready, status: "FREE" }, [], TODAY), { kind: "none" })
  assert.equal(reminderKey("not_confirmed", "2026-11-15"), "not_confirmed:2026-11-15")
})

test("auto-open preview: shows what happens on the ready date before it comes", () => {
  const lease: LeaseContract[] = [{ status: "ACTIVE", endDate: "2026-11-30" }]
  const preview = (overrides: Partial<AvailabilityFields>, contracts: LeaseContract[] = lease) =>
    autoOpenPreview(premise(overrides), contracts, TODAY)
  assert.deepEqual(preview({ readyAt: "2026-12-01", autoPublish: true }), {
    action: "open",
    date: "2026-12-01",
    message: "Откроется автоматически 01.12.2026: готовность подтверждена, автопубликация разрешена.",
  })
  assert.equal(preview({ readyAt: "2026-11-19", autoPublish: true }, []).message?.includes("при ближайшей проверке"), true)
  assert.deepEqual(
    [preview({ readyAt: "2026-11-25", autoPublish: true }), preview({ readyAt: "2026-12-01" }), preview({ plannedVacateAt: "2026-12-01" })].map(
      (item) => (item.action === "blocked" ? item.reason : item.action),
    ),
    ["lease_extended", "publication_forbidden", "not_confirmed"],
  )
  assert.deepEqual(preview({}), { action: "none", date: null, message: null })
})

test("auto-open changes: free, tenant unlinked, readiness cleared, visible under the site rule", () => {
  const changes = openChanges({ visibility: "AUTO" }, "ALL")
  assert.deepEqual(changes, {
    status: "FREE",
    tenantId: null,
    visibility: "AUTO",
    plannedVacateAt: null,
    readyAt: null,
    readyConfirmedAt: null,
    readyConfirmedById: null,
    autoPublish: false,
    availabilityNoticeKey: null,
  })
  assert.equal(openChanges({ visibility: "AUTO" }, "FREE_ONLY").visibility, "AUTO")
  assert.equal(openChanges({ visibility: "AUTO" }, "MANUAL").visibility, "SHOWN")
  assert.equal(openChanges({ visibility: "SHOWN" }, "MANUAL").visibility, "SHOWN")
  assert.equal(openChanges({ visibility: "HIDDEN" }, "ALL").visibility, "AUTO")
  assert.equal(openChanges({ visibility: "HIDDEN" }, "MANUAL").visibility, "SHOWN")
})

test("tenant change closes the readiness cycle; the same tenant keeps it and, with 3.7, the occupancy", () => {
  for (const enabled of [false, true]) {
    assert.deepEqual(tenantChangeData({ tenantId: "a" }, "b", enabled), { tenantId: "b", status: "OCCUPIED", ...READINESS_CYCLE_RESET })
    assert.deepEqual(tenantChangeData({ tenantId: "a" }, null, enabled), { tenantId: null, status: "FREE", ...READINESS_CYCLE_RESET })
    assert.deepEqual(tenantChangeData(undefined, "a", enabled), { tenantId: "a", status: "OCCUPIED", ...READINESS_CYCLE_RESET }, "без текущего — закрыть")
  }
  assert.deepEqual(tenantChangeData({ tenantId: "a" }, "a", false), { tenantId: "a", status: "OCCUPIED" }, "Этап 1: занятость из арендатора")
  assert.deepEqual(tenantChangeData({ tenantId: "a" }, "a", true), { tenantId: "a" }, "3.7: «На ремонте» из «Доступности» остаётся")
  assert.deepEqual(tenantChangeData({ tenantId: null }, null, true), { tenantId: null }, "3.7: «Занято» без арендатора остаётся")
  assert.deepEqual(READINESS_CYCLE_RESET, {
    plannedVacateAt: null,
    readyAt: null,
    readyConfirmedAt: null,
    readyConfirmedById: null,
    autoPublish: false,
    availabilityNoticeKey: null,
  })
  const open = { plannedVacateAt: null, readyAt: null, autoPublish: false, availabilityNoticeKey: null }
  assert.equal(hasReadinessCycle(open), false)
  assert.equal(hasReadinessCycle({ ...open, readyAt: new Date() }), true)
  assert.equal(hasReadinessCycle({ ...open, autoPublish: true }), true)
  const since = "2026-11-20T05:05:00.000Z"
  assert.equal(hasReadinessCycle({ ...open, availabilityNoticeKey: pendingReminderKey(reminderKey("not_confirmed", TODAY), since) }), true)
  assert.equal(pendingReminderKey("not_confirmed:2026-11-20", since), `pending:not_confirmed:2026-11-20@${since}`)
  assert.deepEqual(parsePendingReminder(pendingReminderKey("not_confirmed:2026-11-20", since)), { key: "not_confirmed:2026-11-20", since })
  assert.equal(parsePendingReminder("not_confirmed:2026-11-20"), null, "отправленное напоминание не ждёт повтора")
  assert.equal(parsePendingReminder(null), null)
})

/** Подразделения для проверки доступа: руководитель, замещающий и вид. */
function departmentsDb(rows: Array<{ id: string; kind: string; headId?: string; deputyId?: string }>, queries: string[] = []) {
  const matches = (row: (typeof rows)[number], where: Record<string, any>): boolean => {
    if (where.id?.in && !where.id.in.includes(row.id)) return false
    if (typeof where.id === "string" && where.id !== row.id) return false
    if (where.kind && where.kind !== row.kind) return false
    if (where.OR) return where.OR.some((clause: Record<string, any>) => matches(row, clause))
    if (where.headId && where.headId !== row.headId) return false
    if (where.deputyId && where.deputyId !== row.deputyId) return false
    return true
  }
  return {
    department: {
      findMany: async ({ where }: { where: Record<string, any> }) => {
        queries.push(JSON.stringify(where))
        return rows.filter((row) => matches(row, where)).map((row) => ({ id: row.id }))
      },
    },
  } as unknown as PrismaClient
}

test("availability desk: admin, contract officer, head or deputy of a contracts department", async () => {
  const queries: string[] = []
  const db = departmentsDb(
    [
      { id: "contracts", kind: "CONTRACTS", headId: "head", deputyId: "deputy" },
      { id: "maintenance", kind: "MAINTENANCE", headId: "mhead" },
    ],
    queries,
  )
  const who = (id: string, role: string, departmentId: string | null = null) => canHandleAvailability({ id, role, departmentId }, db)
  assert.equal(await who("admin", "ADMIN"), true)
  assert.equal(await who("officer", "CONTRACT_OFFICER"), true)
  assert.deepEqual(queries, [], "администратору и договорному отделу подразделение не нужно")
  assert.equal(await who("head", "DEPT_HEAD"), true)
  assert.equal(await who("member-head", "DEPT_HEAD", "contracts"), true, "DEPT_HEAD в своём договорном подразделении")
  assert.equal(await who("deputy", "EMPLOYEE"), true, "замещающий с ролью EMPLOYEE")
  assert.equal(await who("mhead", "DEPT_HEAD"), false, "руководитель эксплуатации")
  assert.equal(await who("emp", "EMPLOYEE", "contracts"), false, "сотрудник договорного подразделения без замещения")
  assert.equal(await who("tenant", "TENANT"), false)
})

test("catalog: flag off keeps Stage 1 behaviour, flag on follows the rule", () => {
  const hidden = { status: "OCCUPIED" as const, visibility: "HIDDEN" as const, plannedVacateAt: null, readyAt: null }
  const free = { ...hidden, status: "FREE" as const, visibility: "AUTO" as const }
  assert.equal(isCatalogListed(hidden, { enabled: false, rule: "MANUAL", today: TODAY }), true)
  assert.equal(isCatalogListed(hidden, { enabled: true, rule: "ALL", today: TODAY }), false)
  assert.equal(isCatalogListed(free, { enabled: true, rule: "FREE_ONLY", today: TODAY }), true)
  assert.equal(isCatalogListed(free, { enabled: true, rule: "MANUAL", today: TODAY }), false)
})

test("request schemas: patch needs a change, readiness is confirm or revoke with a reason", () => {
  assert.equal(availabilityPatchSchema.safeParse({}).success, false)
  assert.equal(availabilityPatchSchema.safeParse({ reason: "просто так" }).success, false)
  assert.equal(availabilityPatchSchema.safeParse({ visibility: "HIDDEN", tenantId: "x" }).success, false)
  assert.equal(availabilityPatchSchema.safeParse({ plannedVacateAt: "01.12.2026" }).success, false)
  assert.equal(availabilityPatchSchema.safeParse({ plannedVacateAt: null, autoPublish: true }).success, true)
  assert.equal(readinessActionSchema.safeParse({ action: "CONFIRM", readyAt: "2026-12-01" }).success, true)
  assert.equal(readinessActionSchema.safeParse({ action: "CONFIRM" }).success, false)
  assert.equal(readinessActionSchema.safeParse({ action: "REVOKE", reason: "" }).success, false)
  assert.equal(readinessActionSchema.safeParse({ action: "REVOKE", reason: "Аренда продлена до марта" }).success, true)
  assert.equal(displayRuleSchema.safeParse({ rule: "FREE_ONLY" }).success, true)
  assert.equal(displayRuleSchema.safeParse({ rule: "NONE" }).success, false)
})

test("surface: availability API is behind the flag; the desk passes by role and the handler checks the department", () => {
  const on = { UKETRO_FEATURE_PREMISE_AVAILABILITY: "true" }
  const desk = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"]
  assert.deepEqual(getStage1Surface("/api/premises/availability", "GET", { env: {} }), {
    kind: "notFound",
    feature: "premiseAvailability",
  })
  assert.deepEqual(getStage1Surface("/api/premises/availability", "GET", { env: on }), { kind: "allow", requiredRoles: desk })
  assert.deepEqual(getStage1Surface("/api/premises/p1/readiness", "POST", { env: on }), { kind: "allow", requiredRoles: desk })
  assert.deepEqual(getStage1Surface("/api/premises/p1/availability", "PATCH", { env: on }), { kind: "allow", requiredRoles: ["ADMIN"] })
  assert.deepEqual(getStage1Surface("/api/premises/display-rule", "PUT", { env: on }), { kind: "allow", requiredRoles: ["ADMIN"] })
  assert.equal(getStage1Surface("/api/premises/p1/availability", "DELETE", { env: on }).kind, "notFound")
})

test("availability reminder links to the availability screen with the premise highlighted", () => {
  const link = notificationLink({ type: "premise", id: "p 1/2" }, "ADMIN")
  assert.equal(link, "/admin/availability?premise=p%201%2F2")
  assert.equal(isSafeInternalLink(link), true)
  assert.equal(absoluteLink(link, "https://uketro.ru"), "https://uketro.ru/admin/availability?premise=p%201%2F2")
  assert.deepEqual(getStage1Surface("/admin/availability", "GET", { env: { UKETRO_FEATURE_PREMISE_AVAILABILITY: "true" } }), {
    kind: "allow",
    requiredRoles: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"],
  })
})

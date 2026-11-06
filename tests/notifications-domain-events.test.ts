/**
 * Совместимость с доменными событиями платформы (контракт 1.4, раздел 9,
 * `lib/events/publish.ts` чата 1): каждое событие заявки в том виде, в каком
 * его публикует `transition()`, принимается схемой `notify()` без преобразования.
 */
import assert from "node:assert/strict"
import test from "node:test"
import { domainEventSchema } from "../lib/notifications/events"

const TYPES = [
  "request.created",
  "request.assigned",
  "request.reassigned",
  "request.accepted",
  "request.started",
  "request.approvalRequested",
  "request.approved",
  "request.approvalDeclined",
  "request.paused",
  "request.resumed",
  "request.completed",
  "request.returned",
  "request.cancelled",
  "request.rejected",
  "request.reopened",
] as const

function platformEvent(type: (typeof TYPES)[number]) {
  return {
    type,
    requestId: "req_1",
    actorId: null,
    fromStatus: null,
    toStatus: "ASSIGNED",
    assigneeId: "user_2",
    previousAssigneeId: type === "request.reassigned" ? "user_3" : null,
    departmentId: null,
    occurredAt: new Date("2026-10-06T08:00:00.000Z").toISOString(),
  }
}

for (const type of TYPES) {
  test(`platform event ${type} is accepted by notify() as is`, () => {
    const parsed = domainEventSchema.safeParse(platformEvent(type))
    assert.equal(parsed.success, true, parsed.success ? "" : JSON.stringify(parsed.error.issues))
  })
}

test("request.completed carries acceptance and reason from the platform", () => {
  const parsed = domainEventSchema.safeParse({
    ...platformEvent("request.completed"),
    toStatus: "DONE",
    acceptance: "REFUSED",
    acceptanceReason: "Представитель арендатора отказался подписать акт",
  })
  assert.equal(parsed.success, true)
  assert.equal(parsed.success && parsed.data.type === "request.completed" && parsed.data.acceptance, "REFUSED")
})

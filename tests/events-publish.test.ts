/**
 * Шина доменных событий платформы (`lib/events/publish.ts`): обработчик общий
 * для всех копий модуля в процессе. Next собирает instrumentation.ts и
 * маршруты в разные бандлы, и обработчик из переменной модуля до маршрутов
 * не доходил.
 */
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { join } from "node:path"
import test from "node:test"
import type { DomainEvent } from "../lib/events/publish"

test("domain event handler set in one copy of the module is used by another (Next bundles)", async () => {
  // instrumentation.ts и маршруты Next получают разные копии lib/events/publish.ts.
  type Publish = typeof import("../lib/events/publish")
  const load = createRequire(join(process.cwd(), "tests", "events-publish.test.ts"))
  const path = load.resolve("../lib/events/publish")
  const startup = load(path) as Publish
  delete load.cache[path]
  const routes = load(path) as Publish
  assert.notEqual(startup.setDomainEventHandler, routes.setDomainEventHandler, "копии модуля разные")

  const seen: string[] = []
  const original = startup.setDomainEventHandler((event) => void seen.push(`${event.type}:${event.requestId}`))
  try {
    const event: DomainEvent = {
      type: "request.assigned",
      requestId: "req_1",
      actorId: "user_1",
      fromStatus: "NEW",
      toStatus: "ASSIGNED",
      assigneeId: "user_2",
      previousAssigneeId: null,
      departmentId: null,
      occurredAt: "2026-11-02T03:00:00.000Z",
    }
    await routes.publishDomainEvent(event)
    assert.deepEqual(seen, ["request.assigned:req_1"])
  } finally {
    startup.setDomainEventHandler(original)
  }
})

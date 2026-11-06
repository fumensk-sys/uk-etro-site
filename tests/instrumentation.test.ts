import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { setDomainEventHandler } from "../lib/events/publish"
import { notifyDomainEvent } from "../lib/notifications/domain-events"

const source = readFileSync(join(process.cwd(), "instrumentation.ts"), "utf8")

test("instrumentation: every Node.js import sits inside the nodejs runtime branch", () => {
  // Next собирает instrumentation и для edge: импорт вне условия на NEXT_RUNTIME
  // тянет web-push и модули Node в edge-сборку, и `npm run dev` отвечает 500.
  const branch = source.indexOf('if (process.env.NEXT_RUNTIME === "nodejs") {')
  assert.ok(branch > 0)
  const imports = [...source.matchAll(/await import\(/g)].map((match) => match.index ?? -1)
  assert.equal(imports.length, 2)
  for (const index of imports) assert.ok(index > branch)
  assert.doesNotMatch(source, /NEXT_RUNTIME !== "nodejs"\) return/)
})

test("instrumentation: register() connects notify() to platform events and starts no scheduler by default", async () => {
  const saved = { runtime: process.env.NEXT_RUNTIME, scheduler: process.env.UKETRO_SCHEDULER, phase: process.env.NEXT_PHASE }
  const restore = (name: "NEXT_RUNTIME" | "UKETRO_SCHEDULER" | "NEXT_PHASE", value: string | undefined) => {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  const { register } = await import("../instrumentation")
  const original = setDomainEventHandler(() => {})
  try {
    delete process.env.NEXT_PHASE
    process.env.NEXT_RUNTIME = "edge"
    process.env.UKETRO_SCHEDULER = "inprocess"
    await register()
    assert.notEqual(setDomainEventHandler(() => {}), notifyDomainEvent, "в edge ничего не подключается")

    process.env.NEXT_RUNTIME = "nodejs"
    delete process.env.UKETRO_SCHEDULER
    await register()
    assert.equal(setDomainEventHandler(() => {}), notifyDomainEvent)
    assert.equal((globalThis as Record<symbol, unknown>)[Symbol.for("uketro.scheduler")], undefined)
  } finally {
    setDomainEventHandler(original)
    restore("NEXT_RUNTIME", saved.runtime)
    restore("UKETRO_SCHEDULER", saved.scheduler)
    restore("NEXT_PHASE", saved.phase)
  }
})

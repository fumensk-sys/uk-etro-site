import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { NextRequest } from "next/server"
import { createProxy } from "../proxy"
import { getCapability } from "../lib/capabilities"
import { getStage1Surface } from "../lib/stage1-surface"
import {
  canUseEmployeeCabinet,
  countTasks,
  dueState,
  dueText,
  filterTasks,
  filtersQuery,
  parseTaskFilters,
  taskStage,
  taskStatusLabel,
  type TaskListItem,
} from "../lib/employee/tasks"

const root = process.cwd()

// 2026-10-06 11:20 по Новосибирску (UTC+7)
const NOW = new Date("2026-10-06T04:20:00Z")

function task(id: string, status: string, deadline: string | null, createdAt = "2026-10-01T03:00:00Z"): TaskListItem {
  return {
    id,
    number: id,
    subject: id,
    status,
    priority: "MEDIUM",
    deadline: deadline ? new Date(deadline) : null,
    createdAt: new Date(createdAt),
  }
}

const ON = { UKETRO_FEATURE_EMPLOYEE_CABINET: "true", APP_BASE_URL: "https://uketro.ru" }

test("employee cabinet is a flagged module surface for EMPLOYEE and DEPT_HEAD", () => {
  for (const path of ["/employee", "/employee/", "/employee/tasks/abc", "/employee/profile"]) {
    assert.deepEqual(getStage1Surface(path, "GET", { env: ON }), { kind: "allow", requiredRoles: ["EMPLOYEE", "DEPT_HEAD"] }, path)
    assert.deepEqual(getStage1Surface(path, "GET", { env: {} }), { kind: "notFound", feature: "employeeCabinet" }, path)
  }
  assert.equal(getStage1Surface("/employee", "POST", { env: ON }).kind, "notFound")
  assert.equal(getStage1Surface("/employees", "GET", { env: ON }).kind, "notFound")
  assert.equal(getCapability("employeeCabinet", {}).enabled, false)
  assert.equal(getCapability("employeeCabinet", ON).enabled, true)
  assert.equal(canUseEmployeeCabinet("EMPLOYEE"), true)
  assert.equal(canUseEmployeeCabinet("DEPT_HEAD"), true)
  assert.equal(canUseEmployeeCabinet("ADMIN"), false)
  assert.equal(canUseEmployeeCabinet("TENANT"), false)
  assert.equal(canUseEmployeeCabinet(null), false)
})

test("proxy: login for anonymous, 404 for other roles and when the flag is off", async () => {
  const env = ON as unknown as NodeJS.ProcessEnv
  const as = (role: string | null, e = env) =>
    createProxy({ env: e, async readSession() { return role ? ({ userId: "u1", role, sessionId: "s" } as never) : null } })

  const login = await as(null)(new NextRequest("http://localhost/employee/tasks/abc"))
  const location = login.headers.get("location")
  assert.ok(location)
  assert.equal(new URL(location).pathname, "/login")
  assert.equal(new URL(location).searchParams.get("next"), "/employee/tasks/abc")

  // Чужая роль — не сырой JSON: браузер получает штатную русскую 404-страницу.
  for (const role of ["TENANT", "ADMIN", "CONTRACT_OFFICER"]) {
    const response = await as(role)(new NextRequest("http://localhost/employee"))
    assert.equal(response.status, 404, role)
    const rewrite = response.headers.get("x-middleware-rewrite")
    assert.ok(rewrite, `${role}: rewrite`)
    assert.equal(new URL(rewrite).pathname, "/404", role)
    assert.equal(response.headers.get("content-type"), null, role)
    assert.equal(await response.text(), "", role)
  }
  for (const role of ["EMPLOYEE", "DEPT_HEAD"]) {
    assert.equal((await as(role)(new NextRequest("http://localhost/employee"))).status, 200, role)
  }
  const off = await as("EMPLOYEE", { APP_BASE_URL: "https://uketro.ru" } as unknown as NodeJS.ProcessEnv)(new NextRequest("http://localhost/employee"))
  assert.equal(off.status, 404)
  const offRewrite = off.headers.get("x-middleware-rewrite")
  assert.ok(offRewrite)
  assert.equal(new URL(offRewrite).pathname, "/404")
  assert.equal(await off.text(), "")
})

test("proxy matcher covers the employee cabinet", () => {
  const source = readFileSync(join(root, "proxy.ts"), "utf8")
  assert.match(source, /"\/employee\/:path\*"/)
})

test("statuses of stage 1 and of the platform state machine map to cabinet stages", () => {
  assert.equal(taskStage("NEW"), "new")
  assert.equal(taskStage("ASSIGNED"), "new")
  assert.equal(taskStage("IN_PROGRESS"), "progress")
  assert.equal(taskStage("CLARIFICATION"), "paused")
  assert.equal(taskStage("ON_APPROVAL"), "approval")
  assert.equal(taskStage("DONE"), "done")
  assert.equal(taskStage("REJECTED"), "closed")
  assert.equal(taskStatusLabel("CLARIFICATION"), "Уточнение")
  assert.equal(taskStatusLabel("ASSIGNED"), "Назначена")
  assert.equal(taskStatusLabel("NEW"), "Новая")
})

test("due state uses the Novosibirsk calendar day", () => {
  assert.equal(dueState(new Date("2026-10-06T04:00:00Z"), NOW), "overdue")
  assert.equal(dueState(new Date("2026-10-06T16:59:00Z"), NOW), "today") // 23:59 местного
  assert.equal(dueState(new Date("2026-10-06T17:00:00Z"), NOW), "tomorrow") // 00:00 7 октября
  assert.equal(dueState(new Date("2026-10-07T17:00:00Z"), NOW), "later")
  assert.equal(dueState(new Date("2026-10-06T04:00:00Z"), NOW, false), "none")
  assert.equal(dueState(null, NOW), "none")
  assert.equal(dueText(new Date("2026-10-06T03:00:00Z"), NOW), "просрочено на 1 ч 20 мин")
  assert.equal(dueText(new Date("2026-10-06T07:00:00Z"), NOW), "сегодня до 14:00")
})

test("list shows active tasks by default, overdue and nearest first", () => {
  const tasks = [
    task("later", "IN_PROGRESS", "2026-10-09T04:00:00Z"),
    task("done", "DONE", "2026-10-05T04:00:00Z"),
    task("today", "NEW", "2026-10-06T07:00:00Z"),
    task("none", "NEW", null),
    task("overdue", "CLARIFICATION", "2026-10-06T03:00:00Z"),
  ]
  const ids = (list: TaskListItem[]) => list.map((item) => item.id)
  assert.deepEqual(ids(filterTasks(tasks, parseTaskFilters({}), NOW)), ["overdue", "today", "later", "none"])
  assert.deepEqual(ids(filterTasks(tasks, parseTaskFilters({ due: "today" }), NOW)), ["today"])
  assert.deepEqual(ids(filterTasks(tasks, parseTaskFilters({ state: "done" }), NOW)), ["done"])
  assert.deepEqual(ids(filterTasks(tasks, parseTaskFilters({ state: "new", due: "overdue" }), NOW)), [])

  const counts = countTasks(tasks, NOW)
  assert.equal(counts.active, 4)
  assert.equal(counts.overdue, 1)
  assert.equal(counts.fresh, 2)
  assert.equal(counts.done, 1)
})

test("unknown filter values fall back to defaults and default filters stay out of the URL", () => {
  assert.deepEqual(parseTaskFilters({ state: "hacked", due: ["today", "x"] }), { state: "active", due: "today" })
  assert.equal(filtersQuery({ state: "active", due: "any" }), "")
  assert.equal(filtersQuery({ state: "done", due: "overdue" }), "?state=done&due=overdue")
})

test("PWA manifest is scoped to the cabinet and has installable icons", () => {
  const manifest = JSON.parse(readFileSync(join(root, "public/manifest.webmanifest"), "utf8"))
  assert.equal(manifest.start_url, "/employee")
  assert.equal(manifest.scope, "/employee")
  assert.equal(manifest.display, "standalone")
  assert.equal(manifest.lang, "ru")
  const sizes = manifest.icons.map((icon: { sizes: string; purpose: string }) => `${icon.sizes}:${icon.purpose}`)
  assert.ok(sizes.includes("192x192:any"))
  assert.ok(sizes.includes("512x512:any"))
  assert.ok(sizes.includes("512x512:maskable"))
  for (const icon of manifest.icons) {
    assert.ok(existsSync(join(root, "public", icon.src)), icon.src)
  }
  assert.ok(existsSync(join(root, "public/icons/employee-180.png")))
  // Жёлтого в интерфейсе нет
  assert.doesNotMatch(`${manifest.theme_color} ${manifest.background_color}`, /#ff[cd]|#fe[0-9a-f]{4}|yellow/i)
})

test("service worker is a shell only: no caching of task data, push hook is optional", () => {
  const sw = readFileSync(join(root, "public/sw.js"), "utf8")
  assert.match(sw, /try\s*\{\s*importScripts\("\/sw-push\.js"\)/)
  assert.doesNotMatch(sw, /caches\./)
  assert.doesNotMatch(sw, /addEventListener\("fetch"/)
  const register = readFileSync(join(root, "components/employee/sw-register.tsx"), "utf8")
  assert.match(register, /register\("\/sw\.js", \{ scope: "\/employee" \}\)/)
})

test("cabinet pages read only tasks assigned to the current user", () => {
  const queries = readFileSync(join(root, "lib/employee/queries.ts"), "utf8")
  // Чтения заявок; имена исполнителей из истории читаются из User и сюда не входят.
  const wheres = [...queries.matchAll(/prisma\.request\.find\w+\(\{\s*where: \{([^}]*)\}/g)].map((match) => match[1])
  assert.equal(wheres.length, 2)
  for (const where of wheres) assert.match(where, /assignedToId: userId/)
  const card = readFileSync(join(root, "app/employee/tasks/[id]/page.tsx"), "utf8")
  assert.match(card, /getAssignedTask\(currentUser\.id, id\)/)
  assert.match(card, /notFound\(\)/)
})

test("without network the cabinet warns and blocks actions; nothing is cached", () => {
  const layout = readFileSync(join(root, "app/employee/layout.tsx"), "utf8")
  assert.match(layout, /<OfflineBanner \/>/)
  const banner = readFileSync(join(root, "components/employee/offline-banner.tsx"), "utf8")
  assert.match(banner, /Нет связи/)
  for (const file of ["components/employee/task-actions.tsx", "components/employee/assign-sheet.tsx"]) {
    const source = readFileSync(join(root, file), "utf8")
    assert.match(source, /useOnline\(\)/, file)
    assert.match(source, /\|\| !online/, file)
  }
  const sw = readFileSync(join(root, "public/sw.js"), "utf8")
  assert.doesNotMatch(sw, /caches\.|addEventListener\("fetch"/)
})

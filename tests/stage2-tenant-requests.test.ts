import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import type { RequestStatus } from "@prisma/client"
import { filterHelpdeskHistory } from "../lib/helpdesk-history"
import { attachmentKind } from "../lib/request-serializers"
import { requestCardPermissions, requestHistory, requestPaidWork, requestResult, type CardEvent } from "../lib/requests/card"
import { CLOSED_REQUEST_STATUSES, requestStatusGroup, requestStatusView } from "../lib/requests/status-view"
import { getStage1Surface } from "../lib/stage1-surface"

// Заявка арендатора Этапа 2 (ТЗ 3.1.4, сценарий приёмки 2): статусы машины состояний в кабинетах,
// история и результат из RequestEvent, отмена и оценка, документы во вложениях.

const ALL_STATUSES: RequestStatus[] = [
  "NEW", "ASSIGNED", "ACCEPTED", "IN_PROGRESS", "ON_APPROVAL", "PAUSED",
  "RETURNED", "DONE", "CANCELLED", "REJECTED", "CLARIFICATION",
]

test("каждый статус машины состояний имеет подпись, цвет и группу; закрытые не считают срок", () => {
  for (const status of ALL_STATUSES) {
    const view = requestStatusView(status.toLowerCase())
    assert.notEqual(view.label, status.toLowerCase(), `${status}: нет подписи`)
    assert.match(view.className, /^bg-/, status)
  }
  assert.equal(requestStatusView("assigned").label, "Назначена")
  assert.equal(requestStatusView("on_approval").label, "На согласовании")
  assert.deepEqual(
    ALL_STATUSES.filter((status) => requestStatusView(status).closed).sort(),
    ["CANCELLED", "DONE", "REJECTED"],
  )
  assert.deepEqual([...CLOSED_REQUEST_STATUSES].sort(), ["CANCELLED", "DONE", "REJECTED"])
  assert.equal(requestStatusGroup("paused"), "clarification")
  assert.equal(requestStatusGroup("returned"), "in_progress")
  assert.equal(requestStatusGroup("неизвестный"), "new")
})

test("фильтр истории заявок: «В работе» включает принятые, паузу и согласование, «Отклонена» — отмену", () => {
  const rows = ["new", "assigned", "accepted", "in_progress", "on_approval", "paused", "clarification", "returned", "done", "rejected", "cancelled"]
    .map((status) => ({ id: status, status }))
  const ids = (filter: string) => filterHelpdeskHistory(rows, filter).map((row) => row.id)
  assert.deepEqual(ids("new"), ["new", "assigned"])
  assert.deepEqual(ids("in_progress"), ["accepted", "in_progress", "on_approval", "paused", "clarification", "returned"])
  assert.deepEqual(ids("done"), ["done"])
  assert.deepEqual(ids("rejected"), ["rejected", "cancelled"])
  assert.equal(ids("all").length, rows.length)
})

const at = (minute: number) => new Date(Date.UTC(2026, 10, 3, 9, minute))
const event = (id: string, action: string, toStatus: RequestStatus | null, payload: unknown = {}, minute = 0): CardEvent => ({
  id,
  action,
  fromStatus: null,
  toStatus,
  payload,
  createdAt: at(minute),
})

test("история: только смены статуса, без просмотров и платных работ; причина — у отмены и отклонения", () => {
  const history = requestHistory([
    event("e1", "assign", "ASSIGNED", { assigneeId: "m1", previousAssigneeId: null }, 1),
    event("e2", "view", "ASSIGNED", {}, 2),
    event("e3", "accept", "ACCEPTED", {}, 3),
    event("e4", "assign", "ACCEPTED", { assigneeId: "m2", previousAssigneeId: "m1" }, 4),
    event("e5", "submit_for_approval", "ON_APPROVAL", { comment: "Нужна замена щита" }, 5),
    event("e6", "paid_work.approve", "ON_APPROVAL", { paidWorkStatusTo: "APPROVED_PAID" }, 6),
    event("e7", "approve", "ACCEPTED", {}, 7),
    event("e8", "pause", "PAUSED", { reason: "Ждём щит со склада" }, 8),
    event("e9", "legacy_status", "IN_PROGRESS", {}, 9),
    event("e10", "cancel", "CANCELLED", { reason: "Проблема решилась" }, 10),
  ])
  assert.deepEqual(history.map((item) => item.id), ["e1", "e3", "e4", "e5", "e7", "e8", "e9", "e10"])
  assert.deepEqual(history.map((item) => item.label), [
    "Назначен исполнитель",
    "Исполнитель принял заявку",
    "Назначен другой исполнитель",
    "Заявка передана на согласование",
    "Согласование завершено, заявка снова у исполнителя",
    "Работы приостановлены",
    "Статус изменён: В работе",
    "Заявка отменена",
  ])
  // Внутренние причины (пауза, согласование) автору не показываются; отмена — показывается.
  assert.deepEqual(history.map((item) => item.reason), [null, null, null, null, null, null, null, "Проблема решилась"])
  assert.equal(history[0].status, "assigned")
  assert.equal(history[0].statusLabel, "Назначена")
  assert.equal(history[0].at, at(1).toISOString())
  assert.doesNotMatch(JSON.stringify(history), /Нужна замена щита|Ждём щит|APPROVED_PAID/)
})

test("результат: данные приёмки из последнего complete; без события — только время завершения", () => {
  const done = { status: "DONE" as const, completedAt: at(30) }
  assert.equal(requestResult({ status: "IN_PROGRESS", completedAt: null }, []), null)

  const accepted = requestResult(done, [
    event("c1", "complete", "DONE", { acceptance: "REFUSED", acceptanceReason: "Нет представителя", acceptedAt: null }, 10),
    event("r1", "return_for_rework", "RETURNED", { reason: "Пятна на стене" }, 12),
    event("c2", "complete", "DONE", { acceptance: "ACCEPTED", acceptedByName: "Иванова А. П.", acceptedAt: at(29).toISOString(), comment: "Заменили автомат" }, 20),
  ])
  assert.deepEqual(accepted, {
    completedAt: at(30).toISOString(),
    acceptance: "ACCEPTED",
    acceptanceLabel: "Работу принял представитель на объекте",
    acceptedByName: "Иванова А. П.",
    acceptedAt: at(29).toISOString(),
    acceptanceReason: null,
    comment: "Заменили автомат",
  })

  const absent = requestResult(done, [event("c1", "complete", "DONE", { acceptance: "ABSENT", acceptanceReason: "Офис закрыт", acceptedByName: "лишнее" })])
  assert.equal(absent?.acceptanceLabel, "Принимающего не было на объекте")
  assert.equal(absent?.acceptanceReason, "Офис закрыт")
  assert.equal(absent?.acceptedByName, null)

  // Заявка, завершённая на экране Этапа 1 (legacy_status), события complete не имеет.
  assert.deepEqual(requestResult(done, [event("l1", "legacy_status", "DONE")]), {
    completedAt: at(30).toISOString(),
    acceptance: null,
    acceptanceLabel: null,
    acceptedByName: null,
    acceptedAt: null,
    acceptanceReason: null,
    comment: null,
  })
})

test("действия карточки: отмена по таблице переходов, оценка — автору выполненной неоценённой заявки", () => {
  type Actor = { id: string; role: string; departmentId: string | null }
  const env = { UKETRO_FEATURE_RATINGS: "true" }
  const tenant: Actor = { id: "tenant", role: "TENANT", departmentId: null }
  const other: Actor = { id: "other-tenant", role: "TENANT", departmentId: null }
  const admin: Actor = { id: "admin", role: "ADMIN", departmentId: null }
  const master: Actor = { id: "master", role: "EMPLOYEE", departmentId: "d1" }
  const scope = { managedDepartmentIds: [], narrowEmployees: true }
  const card = (status: RequestStatus, rating: number | null = null) => ({
    status,
    rating,
    authorId: "tenant",
    assignedToId: "master",
    departmentId: "d1",
  })
  const can = (actor: Actor, status: RequestStatus, rating: number | null = null, flags: Record<string, string> = env) =>
    requestCardPermissions({ request: card(status, rating), actor, scope, env: flags })

  assert.equal(can(tenant, "NEW").canCancel, true)
  assert.equal(can(tenant, "ASSIGNED").canCancel, true)
  assert.equal(can(tenant, "ACCEPTED").canCancel, false, "после принятия отменяет руководитель")
  assert.equal(can(other, "NEW").canCancel, false)
  assert.equal(can(master, "NEW").canCancel, false)
  assert.equal(can(admin, "PAUSED").canCancel, true)
  assert.equal(can(admin, "DONE").canCancel, false)

  assert.equal(can(tenant, "DONE").canRate, true)
  assert.equal(can(tenant, "DONE", 5).canRate, false, "оценка ставится один раз")
  assert.equal(can(tenant, "IN_PROGRESS").canRate, false)
  assert.equal(can(other, "DONE").canRate, false)
  assert.equal(can(admin, "DONE").canRate, false)
  assert.equal(can(tenant, "DONE", null, {}).canRate, false, "флаг ratings выключен")

  // Раздел «Платные работы» — договорному отделу и администратору при флаге модуля.
  const paid = { ...env, UKETRO_FEATURE_PAID_WORKS: "true" }
  const officer: Actor = { id: "officer", role: "CONTRACT_OFFICER", departmentId: null }
  assert.equal(can(officer, "ON_APPROVAL", null, paid).canManagePaidWork, true)
  assert.equal(can(admin, "NEW", null, paid).canManagePaidWork, true)
  assert.equal(can(admin, "NEW", null, env).canManagePaidWork, false, "флаг paidWorks выключен")
  for (const actor of [tenant, master]) assert.equal(can(actor, "ON_APPROVAL", null, paid).canManagePaidWork, false, actor.role)
})

test("платные работы в карточке: запрос мастера без решения и состояние маршрута", () => {
  assert.deepEqual(requestPaidWork({ status: "ON_APPROVAL", paidWorkStatus: "NOT_REQUIRED" }), {
    status: "NOT_REQUIRED",
    label: "Мастер запросил согласование",
    awaitingDecision: true,
  })
  assert.deepEqual(requestPaidWork({ status: "ON_APPROVAL", paidWorkStatus: "AWAITING_PAYMENT" }), {
    status: "AWAITING_PAYMENT",
    label: "Согласовано, ждём оплату",
    awaitingDecision: true,
  })
  assert.deepEqual(requestPaidWork({ status: "ACCEPTED", paidWorkStatus: "APPROVED_PAID" }), {
    status: "APPROVED_PAID",
    label: "Согласовано и оплачено",
    awaitingDecision: false,
  })
  assert.equal(requestPaidWork({ status: "NEW", paidWorkStatus: null }).label, "По договору")
  // Карточка ведёт в раздел сразу на эту заявку.
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8")
  assert.match(read("app/admin/requests/[id]/page.tsx"), /\/admin\/paid-works\?request=/)
  assert.match(read("app/admin/paid-works/page.tsx"), /get\("request"\)/)
})

test("вложение: фото или документ по расширению, которое выбрал сервер", () => {
  assert.equal(attachmentKind("/api/uploads/1-a-akt.pdf"), "document")
  assert.equal(attachmentKind("/api/uploads/1-a-pismo.DOCX"), "document")
  assert.equal(attachmentKind("/api/uploads/1-a-photo.jpeg"), "image")
  assert.equal(attachmentKind("/api/uploads/1-a-photo.png"), "image")
})

test("отмена заявки: маршрут модуля requests, без флага helpdesk — 404", () => {
  const env = { UKETRO_FEATURE_HELPDESK: "true" }
  assert.deepEqual(getStage1Surface("/api/requests/r1/cancel", "POST", { env }), {
    kind: "allow",
    requiredRoles: ["TENANT", "ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"],
  })
  assert.equal(getStage1Surface("/api/requests/r1/cancel", "POST", { env: {} }).kind, "notFound")
  assert.equal(getStage1Surface("/api/requests/r1/cancel", "GET", { env }).kind, "notFound")
})

test("кабинет арендатора: карточка показывает историю, результат, отмену и документы", () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8")
  const card = read("app/dashboard/requests/[id]/page.tsx")
  for (const part of ["RequestHistory", "RequestResult", "RequestAttachments", "AttachmentUpload", "permissions.canCancel", "requestStatusView"]) {
    assert.match(card, new RegExp(part.replace(".", "\\.")), part)
  }
  // Пустая кнопка отмены Этапа 1 не возвращается: кнопку даёт только разрешение сервера.
  assert.doesNotMatch(card, /statusConfig/)
  const create = read("app/dashboard/requests/new/page.tsx")
  // Выбор файлов, проверка типа и размера вынесены в components/tenant/upload.tsx (экран 3 дизайна).
  const upload = read("components/tenant/upload.tsx")
  assert.match(upload, /application\/pdf/)
  assert.match(upload, /\.docx|docx/)
  assert.match(create, /components\/tenant\/upload/)
  assert.match(create, /failedUploads/)
  for (const rel of ["app/admin/requests/[id]/page.tsx", "app/landlord/requests/page.tsx", "app/dashboard/requests/page.tsx"]) {
    assert.doesNotMatch(read(rel), /statusConfig\[request\.status\]/, `${rel}: падает на новых статусах`)
  }
  // Плитка «Заявки» на главной кабинета считает открытыми и назначенные, принятые, приостановленные.
  const home = read("app/dashboard/page.tsx")
  assert.match(home, /notIn: \[\.\.\.CLOSED_REQUEST_STATUSES\]/)
  assert.doesNotMatch(home, /"NEW", "IN_PROGRESS", "CLARIFICATION"/)
})

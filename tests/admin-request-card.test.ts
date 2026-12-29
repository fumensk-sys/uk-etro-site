import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import type { RequestStatus } from "@prisma/client"
import {
  collectEventUserIds,
  requestCardPermissions,
  requestResult,
  staffRequestHistory,
  type CardEvent,
  type CardPerson,
} from "../lib/requests/card"
import { createLoadRequestCard } from "../lib/requests/card-loader"
import { formatRequestDate, formatRequestDateTime, formatRequestDateTimeShort } from "../lib/requests/format-time"
import { planTransition } from "../lib/requests/state-machine"

const ENV_ALL = {
  UKETRO_FEATURE_HELPDESK: "true",
  UKETRO_FEATURE_DEPARTMENTS: "true",
  UKETRO_FEATURE_EMPLOYEE_CABINET: "true",
  UKETRO_FEATURE_PAID_WORKS: "true",
  UKETRO_FEATURE_MAIL: "true",
  UKETRO_FEATURE_RATINGS: "true",
}

const at = (iso: string) => new Date(iso)

const ADMIN: CardPerson = { id: "u-admin", name: "Алексей Администраторов", role: "ADMIN", roleLabel: "Администратор" }
const HEAD: CardPerson = { id: "u-head", name: "Анна Руководитель", role: "DEPT_HEAD", roleLabel: "Руководитель подразделения" }
const OFFICER: CardPerson = { id: "u-officer", name: "Ольга Договорная", role: "CONTRACT_OFFICER", roleLabel: "Договорной отдел" }
const EMP1: CardPerson = { id: "u-emp1", name: "Дмитрий Мастеров", role: "EMPLOYEE", roleLabel: "Сотрудник" }
const EMP2: CardPerson = { id: "u-emp2", name: "Роман Инженеров", role: "EMPLOYEE", roleLabel: "Сотрудник" }
const TENANT: CardPerson = { id: "u-tenant", name: "Иван Арендатор", role: "TENANT", roleLabel: "Арендатор" }

const USERS: Record<string, CardPerson> = Object.fromEntries(
  [ADMIN, HEAD, OFFICER, EMP1, EMP2, TENANT].map((user) => [user.id, user]),
)

test("единое форматирование дат и времени строго в Asia/Novosibirsk (UTC+7)", () => {
  // 2026-12-24T08:35:00Z → в Новосибирске (UTC+7) 24.12.2026 в 15:35
  const utc = "2026-12-24T08:35:00.000Z"
  assert.equal(formatRequestDate(utc), "24.12.2026")
  assert.equal(formatRequestDateTime(utc), "24.12.2026 в 15:35")
  assert.equal(formatRequestDateTimeShort(utc), "24.12.2026 15:35")
  // Переход через полночь: 2026-12-24T19:15:00Z → 25.12.2026 в 02:15
  assert.equal(formatRequestDateTime("2026-12-24T19:15:00.000Z"), "25.12.2026 в 02:15")
})

test("state-machine сохраняет reason и slaDeadline при назначении и hasSignature при завершении", () => {
  const scope = { managedDepartmentIds: ["d1"], narrowEmployees: true }
  const assignPlan = planTransition({
    request: { status: "IN_PROGRESS", assignedToId: EMP1.id, authorId: TENANT.id, departmentId: "d1" },
    action: "assign",
    actor: { id: ADMIN.id, role: "ADMIN", departmentId: null },
    scope,
    payload: {
      assigneeId: EMP2.id,
      reason: "Перераспределение нагрузки",
      slaDeadline: "2026-12-25T10:00:00.000Z",
      previousSlaDeadline: "2026-12-24T10:00:00.000Z",
    },
  })
  assert.equal(assignPlan.eventPayload.assigneeId, EMP2.id)
  assert.equal(assignPlan.eventPayload.previousAssigneeId, EMP1.id)
  assert.equal(assignPlan.eventPayload.reason, "Перераспределение нагрузки")
  assert.equal(assignPlan.eventPayload.slaDeadline, "2026-12-25T10:00:00.000Z")
  assert.equal(assignPlan.eventPayload.previousSlaDeadline, "2026-12-24T10:00:00.000Z")

  const completeWithSig = planTransition({
    request: { status: "IN_PROGRESS", assignedToId: EMP2.id, authorId: TENANT.id, departmentId: "d1" },
    action: "complete",
    actor: { id: EMP2.id, role: "EMPLOYEE", departmentId: "d1" },
    scope,
    payload: {
      acceptance: "ACCEPTED",
      acceptedByName: "Мария Смирнова",
      signatureId: "sig-photo-1",
    },
  })
  assert.equal(completeWithSig.eventPayload.hasSignature, true)
})

test("staffRequestHistory показывает автора, переназначения from → to, срок, причины, решения и подпись без сырых CUID", () => {
  const events: CardEvent[] = [
    {
      id: "e0",
      action: "CREATE",
      fromStatus: null,
      toStatus: "NEW",
      actorId: ADMIN.id,
      actor: ADMIN,
      payload: { source: "mail", mailMessageId: "mail-1" },
      createdAt: at("2026-12-24T08:30:00.000Z"),
    },
    {
      id: "e1",
      action: "assign",
      fromStatus: "NEW",
      toStatus: "ASSIGNED",
      actorId: ADMIN.id,
      payload: { assigneeId: EMP1.id, previousAssigneeId: null, slaDeadline: "2026-12-25T10:00:00.000Z" },
      createdAt: at("2026-12-24T08:35:00.000Z"),
    },
    {
      id: "e2",
      action: "accept",
      fromStatus: "ASSIGNED",
      toStatus: "ACCEPTED",
      actorId: EMP1.id,
      payload: {},
      createdAt: at("2026-12-24T08:37:00.000Z"),
    },
    {
      id: "e3",
      action: "assign",
      fromStatus: "ACCEPTED",
      toStatus: "ASSIGNED",
      actorId: HEAD.id,
      payload: { assigneeId: EMP2.id, previousAssigneeId: EMP1.id, reason: "Сотрудник отсутствует" },
      createdAt: at("2026-12-24T08:40:00.000Z"),
    },
    {
      id: "e4",
      action: "pause",
      fromStatus: "IN_PROGRESS",
      toStatus: "PAUSED",
      actorId: EMP2.id,
      payload: { reason: "Нет доступа в помещение" },
      createdAt: at("2026-12-24T08:45:00.000Z"),
    },
    {
      id: "e5",
      action: "submit_for_approval",
      fromStatus: "IN_PROGRESS",
      toStatus: "ON_APPROVAL",
      actorId: EMP2.id,
      payload: { assigneeId: EMP2.id, comment: "Требуется замена вводного автомата 40А" },
      createdAt: at("2026-12-24T08:50:00.000Z"),
    },
    {
      id: "e6",
      action: "paid_work.include",
      fromStatus: "ON_APPROVAL",
      toStatus: "ON_APPROVAL",
      actorId: OFFICER.id,
      payload: { paidWorkStatusFrom: "PENDING", paidWorkStatusTo: "NOT_REQUIRED", paidWorkEventId: "pwe-1" },
      createdAt: at("2026-12-24T09:00:00.000Z"),
    },
    {
      id: "e7",
      action: "approve",
      fromStatus: "ON_APPROVAL",
      toStatus: "ACCEPTED",
      actorId: OFFICER.id,
      idempotencyKey: "paid-work:pwe-1:approve",
      payload: {},
      createdAt: at("2026-12-24T09:00:01.000Z"),
    },
    {
      id: "e8",
      action: "complete",
      fromStatus: "IN_PROGRESS",
      toStatus: "DONE",
      actorId: EMP2.id,
      idempotencyKey: "employee:complete-1",
      payload: {
        acceptance: "ACCEPTED",
        acceptedByName: "Мария Смирнова",
        acceptedAt: "2026-12-24T09:30:00.000Z",
        comment: "Автомат заменён, проверено под нагрузкой",
      },
      createdAt: at("2026-12-24T09:30:00.000Z"),
    },
    {
      id: "e9",
      action: "assign",
      fromStatus: "RETURNED",
      toStatus: "ASSIGNED",
      actorId: ADMIN.id,
      payload: { assigneeId: "cm9deletedusercuid0000001", previousAssigneeId: EMP2.id },
      createdAt: at("2026-12-24T09:40:00.000Z"),
    },
  ]

  // Проверяем сбор всех userId из событий
  const collected = collectEventUserIds(events)
  assert.ok(collected.includes(EMP1.id))
  assert.ok(collected.includes(EMP2.id))
  assert.ok(collected.includes("cm9deletedusercuid0000001"))

  const history = staffRequestHistory({
    request: { createdAt: at("2026-12-24T08:30:00.000Z"), author: ADMIN },
    events,
    usersById: USERS,
    paidWorkEventsById: {
      "pwe-1": {
        id: "pwe-1",
        type: "INCLUDED",
        fromStatus: "PENDING",
        toStatus: "NOT_REQUIRED",
        comment: "Входит в договор № 14, п. 3.2",
        actor: OFFICER,
      },
    },
    signatures: [{ completionKey: "employee:complete-1", signerName: "Мария Смирнова", url: "/api/files/sig-1" }],
    canManagePaidWork: true,
  })

  // e6 (paid_work.include) и e7 (approve) схлопнулись в одну строку согласования без дубля
  assert.equal(history.some((item) => item.id === "e6"), false)
  assert.equal(history.some((item) => item.id === "e7"), true)

  const assign1 = history.find((item) => item.id === "e1")!
  assert.equal(assign1.actor?.name, "Алексей Администраторов")
  assert.equal(assign1.actor?.roleLabel, "Администратор")
  assert.deepEqual(assign1.details, [
    { label: "Исполнитель", value: "Дмитрий Мастеров" },
    { label: "Срок", value: "25.12.2026 17:00" },
  ])

  const accept = history.find((item) => item.id === "e2")!
  assert.equal(accept.actor?.name, "Дмитрий Мастеров")
  assert.deepEqual(accept.details, [{ label: "Принял в работу", value: "Дмитрий Мастеров" }])

  const reassign = history.find((item) => item.id === "e3")!
  assert.equal(reassign.label, "Назначен другой исполнитель")
  assert.equal(reassign.actor?.name, "Анна Руководитель")
  assert.deepEqual(reassign.details, [{ label: "Исполнитель", value: "Дмитрий Мастеров → Роман Инженеров" }])
  assert.equal(reassign.reason, "Сотрудник отсутствует")

  const paused = history.find((item) => item.id === "e4")!
  assert.equal(paused.reason, "Нет доступа в помещение")

  const approved = history.find((item) => item.id === "e7")!
  assert.equal(approved.actor?.name, "Ольга Договорная")
  assert.deepEqual(approved.details, [
    { label: "Решение", value: "Входит в договор" },
    { label: "Комментарий", value: "Входит в договор № 14, п. 3.2" },
  ])

  const done = history.find((item) => item.id === "e8")!
  assert.deepEqual(done.details, [
    { label: "Приёмка", value: "Принял(а) Мария Смирнова" },
    { label: "Подпись", value: "Подпись получена" },
    { label: "Комментарий", value: "Автомат заменён, проверено под нагрузкой" },
  ])

  // Удалённый пользователь не утекает сырым CUID
  assert.doesNotMatch(JSON.stringify(history), /cm9deletedusercuid0000001/)
  const deletedAssign = history.find((item) => item.id === "e9")!
  assert.deepEqual(deletedAssign.details, [{ label: "Исполнитель", value: "Роман Инженеров → Сотрудник УК" }])
})

test("loadRequestCard отдаёт фото до/после (на любом статусе), вложения и историю ADMIN/DEPT_HEAD и скрывает PaidWorkDocument/MailLink от ролей без доступа", async () => {
  const createdAt = at("2026-12-24T08:00:00.000Z")
  const paidWorkDocQueryCalls: string[] = []
  const mailLinkQueryCalls: string[] = []

  const makeLoader = (status: RequestStatus) =>
    createLoadRequestCard({
      loadScope: async (viewer) => ({
        managedDepartmentIds: viewer.role === "DEPT_HEAD" ? ["dept-1"] : [],
        narrowEmployees: true,
        paidWorkQueue: true,
      }),
      readAttachmentSize: async () => 245_760,
      db: {
        request: {
          findFirst: async () => ({
            id: "req-1",
            number: 1042,
            premiseId: "prem-1",
            authorId: TENANT.id,
            assignedToId: EMP2.id,
            departmentId: "dept-1",
            type: "ELECTRICAL",
            priority: "HIGH",
            subject: "Замена автомата в щитке",
            description: "Выбивает вводной автомат",
            status,
            slaDeadline: at("2026-12-25T10:00:00.000Z"),
            completedAt: status === "DONE" ? at("2026-12-24T10:00:00.000Z") : null,
            rating: null,
            ratingComment: null,
            ratedAt: null,
            isPlanned: false,
            recurrence: "NONE",
            externalAddress: "",
            externalAddressNote: "",
            paidWorkStatus: "AWAITING_PAYMENT",
            createdAt,
            author: { id: TENANT.id, firstName: "Иван", lastName: "Арендатор", email: "tenant@example.test", role: "TENANT" },
            assignedTo: { id: EMP2.id, firstName: "Роман", lastName: "Инженеров", email: "emp2@example.test", role: "EMPLOYEE" },
            premise: {
              id: "prem-1",
              number: "204",
              floor: 2,
              area: 48,
              status: "OCCUPIED",
              buildingId: "b1",
              building: { id: "b1", name: "Корпус А", address: "ул. Станционная, 30" },
            },
            workType: {
              id: "wt-1",
              name: "Электромонтажные работы",
              photosBeforeRequired: true,
              photosAfterRequired: true,
            },
            comments: [],
            attachments: [
              {
                id: "att-1",
                requestId: "req-1",
                fileUrl: "/api/uploads/1-act.pdf",
                fileName: "Схема щитка.pdf",
                createdAt: at("2026-12-24T08:00:02.000Z"),
              },
            ],
            paidWork: {
              id: "pw-1",
              conditions: "Работы в нерабочее время",
              decidedAt: at("2026-12-24T09:00:00.000Z"),
              paidAt: null,
              declineReason: null,
              permitReason: null,
            },
          }),
        },
        requestEvent: {
          findMany: async () => [
            {
              id: "ev-create",
              actorId: ADMIN.id,
              action: "CREATE",
              fromStatus: null,
              toStatus: "NEW",
              payload: { source: "mail", mailMessageId: "msg-77" },
              idempotencyKey: null,
              createdAt,
              actor: { id: ADMIN.id, firstName: "Алексей", lastName: "Администраторов", role: "ADMIN" },
            },
            {
              id: "ev-assign",
              actorId: ADMIN.id,
              action: "assign",
              fromStatus: "NEW",
              toStatus: "ASSIGNED",
              payload: { assigneeId: EMP1.id, previousAssigneeId: null },
              idempotencyKey: null,
              createdAt: at("2026-12-24T08:10:00.000Z"),
              actor: { id: ADMIN.id, firstName: "Алексей", lastName: "Администраторов", role: "ADMIN" },
            },
            {
              id: "ev-reassign",
              actorId: HEAD.id,
              action: "assign",
              fromStatus: "ASSIGNED",
              toStatus: "ASSIGNED",
              payload: { assigneeId: EMP2.id, previousAssigneeId: EMP1.id },
              idempotencyKey: null,
              createdAt: at("2026-12-24T08:15:00.000Z"),
              actor: { id: HEAD.id, firstName: "Анна", lastName: "Руководитель", role: "DEPT_HEAD" },
            },
            {
              id: "ev-pw-doc",
              actorId: OFFICER.id,
              action: "paid_work.document",
              fromStatus: "ON_APPROVAL",
              toStatus: "ON_APPROVAL",
              payload: { paidWorkEventId: "pwe-doc", documentKind: "INVOICE" },
              idempotencyKey: null,
              createdAt: at("2026-12-24T08:55:00.000Z"),
              actor: { id: OFFICER.id, firstName: "Ольга", lastName: "Договорная", role: "CONTRACT_OFFICER" },
            },
          ],
        },
        requestPhoto: {
          findMany: async () => [
            {
              id: "ph-before",
              stage: "BEFORE",
              fileId: "file-before",
              uploadedById: EMP2.id,
              completionKey: null,
              signerName: null,
              createdAt: at("2026-12-24T08:25:00.000Z"),
            },
            {
              id: "ph-after",
              stage: "AFTER",
              fileId: "file-after",
              uploadedById: EMP2.id,
              completionKey: null,
              signerName: null,
              createdAt: at("2026-12-24T09:15:00.000Z"),
            },
            {
              id: "ph-quarantine",
              stage: "AFTER",
              fileId: "file-quarantine",
              uploadedById: EMP2.id,
              completionKey: null,
              signerName: null,
              createdAt: at("2026-12-24T09:16:00.000Z"),
            },
          ],
        },
        storedFile: {
          findMany: async () => [
            { id: "file-before", originalName: "до-работ.jpg", mime: "image/jpeg", size: 320_000, uploadedById: EMP2.id },
            { id: "file-after", originalName: "после-работ.jpg", mime: "image/jpeg", size: 410_000, uploadedById: EMP2.id },
            // file-quarantine намеренно не READY → не возвращается
          ],
        },
        mailLink: {
          findMany: async () => {
            mailLinkQueryCalls.push("called")
            return [
              {
                id: "ml-1",
                messageId: "msg-77",
                createdAt,
                message: {
                  id: "msg-77",
                  subject: "Срочно: отключается автомат в пом. 204",
                  receivedAt: at("2026-12-24T07:55:00.000Z"),
                  sentAt: null,
                },
              },
            ]
          },
        },
        paidWorkEvent: {
          findMany: async () => [
            {
              id: "pwe-doc",
              type: "DOCUMENT_ADDED",
              fromStatus: null,
              toStatus: null,
              comment: "Счёт (PDF): Секретный-счёт-45000.pdf",
              actor: { id: OFFICER.id, firstName: "Ольга", lastName: "Договорная", role: "CONTRACT_OFFICER" },
            },
          ],
        },
        paidWorkDocument: {
          findMany: async () => {
            paidWorkDocQueryCalls.push("called")
            return [
              {
                id: "pwd-1",
                kind: "INVOICE",
                createdAt: at("2026-12-24T08:55:00.000Z"),
                file: {
                  id: "file-invoice-1",
                  originalName: "Секретный-счёт-45000.pdf",
                  mime: "application/pdf",
                  size: 88_000,
                  uploadedBy: { id: OFFICER.id, firstName: "Ольга", lastName: "Договорная", role: "CONTRACT_OFFICER" },
                },
              },
            ]
          },
        },
        user: {
          findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
            where.id.in
              .filter((id) => id === EMP1.id)
              .map(() => ({ id: EMP1.id, firstName: "Дмитрий", lastName: "Мастеров", role: "EMPLOYEE" })),
        },
      } as never,
    })

  // 1. ADMIN видит фото до/после на статусе IN_PROGRESS (не только DONE!), вложения, PaidWorkDocument, MailLink и историю
  const adminCard = await makeLoader("IN_PROGRESS")("req-1", { id: ADMIN.id, role: "ADMIN", departmentId: null }, ENV_ALL)
  assert.ok(adminCard)
  assert.equal(adminCard.photoReport?.before.length, 1)
  assert.equal(adminCard.photoReport?.after.length, 1)
  assert.equal(adminCard.photoReport?.before[0].uploadedBy?.name, "Роман Инженеров")
  assert.equal(adminCard.photoReport?.required.before, true)
  assert.equal(adminCard.photoReport?.required.after, true)
  assert.equal(adminCard.attachments.length, 1)
  assert.equal(adminCard.attachments[0].size, 245_760)
  assert.equal(adminCard.attachments[0].source, "mail")
  assert.equal(adminCard.attachments[0].sourceLabel, "Из письма")
  assert.equal(adminCard.paidWorkDocuments?.length, 1)
  assert.equal(adminCard.paidWorkDocuments?.[0].fileName, "Секретный-счёт-45000.pdf")
  assert.equal(adminCard.mailLinks?.length, 1)
  assert.equal(adminCard.mailLinks?.[0].href, "/admin/mail/queue?message=msg-77")
  assert.equal(adminCard.permissions.canUploadAttachment, true)
  const reassignItem = adminCard.history.find((item) => item.id === "ev-reassign")
  assert.deepEqual(reassignItem?.details, [{ label: "Исполнитель", value: "Дмитрий Мастеров → Роман Инженеров" }])

  // 2. CONTRACT_OFFICER тоже видит PaidWorkDocument и MailLink
  const officerCard = await makeLoader("ON_APPROVAL")("req-1", { id: OFFICER.id, role: "CONTRACT_OFFICER", departmentId: null }, ENV_ALL)
  assert.equal(officerCard?.paidWorkDocuments?.length, 1)
  assert.equal(officerCard?.mailLinks?.length, 1)
  assert.equal(officerCard?.permissions.canUploadAttachment, true)

  // 3. DEPT_HEAD видит фото до/после, вложения, историю переназначений и может догрузить вложение,
  //    но НЕ получает PaidWorkDocument, финансовые события и MailLink!
  paidWorkDocQueryCalls.length = 0
  mailLinkQueryCalls.length = 0
  const headCard = await makeLoader("IN_PROGRESS")("req-1", { id: HEAD.id, role: "DEPT_HEAD", departmentId: "dept-1" }, ENV_ALL)
  assert.ok(headCard)
  assert.equal(headCard.photoReport?.before.length, 1)
  assert.equal(headCard.photoReport?.after.length, 1)
  assert.equal(headCard.attachments.length, 1)
  assert.equal(headCard.permissions.canUploadAttachment, true)
  assert.equal(headCard.paidWork, null)
  assert.equal("paidWorkDocuments" in headCard, false)
  assert.equal("mailLinks" in headCard, false)
  assert.equal(paidWorkDocQueryCalls.length, 0, "PaidWorkDocument не запрашивается для DEPT_HEAD")
  assert.equal(mailLinkQueryCalls.length, 0, "MailLink не запрашивается для DEPT_HEAD")
  assert.doesNotMatch(JSON.stringify(headCard), /Секретный-счёт-45000|file-invoice-1|msg-77/)

  // 4. EMPLOYEE и TENANT не получают PaidWorkDocument и MailLink
  for (const viewer of [
    { id: EMP2.id, role: "EMPLOYEE", departmentId: "dept-1" },
    { id: TENANT.id, role: "TENANT", departmentId: null },
  ]) {
    paidWorkDocQueryCalls.length = 0
    mailLinkQueryCalls.length = 0
    const card = await makeLoader("IN_PROGRESS")("req-1", viewer, ENV_ALL)
    assert.ok(card, viewer.role)
    assert.equal(card.paidWork, null, viewer.role)
    assert.equal("paidWorkDocuments" in card, false, viewer.role)
    assert.equal("mailLinks" in card, false, viewer.role)
    assert.equal(paidWorkDocQueryCalls.length, 0, viewer.role)
    assert.equal(mailLinkQueryCalls.length, 0, viewer.role)
    assert.doesNotMatch(JSON.stringify(card), /Секретный-счёт-45000|file-invoice-1|msg-77/, viewer.role)
    if (viewer.role === "TENANT") {
      assert.equal("photoReport" in card, false, "арендатору не отдаётся внутренний photoReport")
      assert.deepEqual(card.permissions, { canCancel: false, canRate: false, canManagePaidWork: false })
    }
  }
})

test("requestResult с подписью возвращает hasSignature и signatureUrl без ломки контракта без подписей", () => {
  const done = { status: "DONE" as const, completedAt: at("2026-12-24T10:00:00.000Z") }
  const events: CardEvent[] = [
    {
      id: "c1",
      action: "complete",
      fromStatus: "IN_PROGRESS",
      toStatus: "DONE",
      idempotencyKey: "employee:k1",
      payload: { acceptance: "ACCEPTED", acceptedByName: "Мария Смирнова", acceptedAt: "2026-12-24T09:58:00.000Z" },
      createdAt: at("2026-12-24T10:00:00.000Z"),
    },
  ]
  const withSig = requestResult(done, events, {
    signatures: [{ completionKey: "employee:k1", signerName: "Мария Смирнова", url: "/api/files/sig-9" }],
  })
  assert.equal(withSig?.hasSignature, true)
  assert.equal(withSig?.signatureUrl, "/api/files/sig-9")

  const withoutOpts = requestResult(done, events)
  assert.equal("hasSignature" in (withoutOpts ?? {}), false)
})

test("права загрузки вложений и просмотра писем соответствуют ролям", () => {
  const scope = { managedDepartmentIds: ["d1"], narrowEmployees: true }
  const req = { status: "IN_PROGRESS" as const, assignedToId: EMP1.id, authorId: TENANT.id, departmentId: "d1", rating: null }
  assert.equal(requestCardPermissions({ request: req, actor: { id: ADMIN.id, role: "ADMIN", departmentId: null }, scope, env: ENV_ALL }).canUploadAttachment, true)
  assert.equal(requestCardPermissions({ request: req, actor: { id: HEAD.id, role: "DEPT_HEAD", departmentId: "d1" }, scope, env: ENV_ALL }).canUploadAttachment, true)
  assert.equal(requestCardPermissions({ request: req, actor: { id: OFFICER.id, role: "CONTRACT_OFFICER", departmentId: null }, scope, env: ENV_ALL }).canUploadAttachment, true)
  assert.equal(requestCardPermissions({ request: req, actor: { id: EMP1.id, role: "EMPLOYEE", departmentId: "d1" }, scope, env: ENV_ALL }).canUploadAttachment, false)
  assert.equal(requestCardPermissions({ request: req, actor: { id: HEAD.id, role: "DEPT_HEAD", departmentId: "d1" }, scope, env: ENV_ALL }).canViewMail, false)
  assert.equal(requestCardPermissions({ request: req, actor: { id: OFFICER.id, role: "CONTRACT_OFFICER", departmentId: null }, scope, env: ENV_ALL }).canViewMail, true)

  for (const closedStatus of ["DONE", "REJECTED", "CANCELLED"] as const) {
    const closedReq = { ...req, status: closedStatus }
    assert.equal(
      requestCardPermissions({ request: closedReq, actor: { id: ADMIN.id, role: "ADMIN", departmentId: null }, scope, env: ENV_ALL }).canUploadAttachment,
      false,
      closedStatus,
    )
    assert.equal(
      requestCardPermissions({ request: closedReq, actor: { id: TENANT.id, role: "TENANT", departmentId: null }, scope, env: ENV_ALL }).canUploadAttachment,
      false,
      closedStatus,
    )
  }
})

test("карточка /admin/requests/[id] монтирует фотоотчёт, блок материалов, дозагрузку и единый просмотрщик", () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8")
  const page = read("app/admin/requests/[id]/page.tsx")
  assert.match(page, /RequestPhotoReportCard/)
  assert.match(page, /RequestAttachments/)
  assert.match(page, /AttachmentUpload/)
  assert.match(page, /RequestHistory/)
  assert.match(page, /paidWorkDocuments=\{request\.paidWorkDocuments\}/)
  assert.match(page, /mailLinks=\{request\.mailLinks\}/)

  // Блок материалов и фотоотчёт идут выше «Истории действий»
  assert.ok(page.indexOf("<RequestAttachments") < page.indexOf("<RequestHistory"))
  assert.ok(page.indexOf("<RequestPhotoReportCard") < page.indexOf("<RequestHistory"))

  // Единый InlineDocumentViewerDialog подключён и в фотоотчёте, и во вложениях
  assert.match(read("components/requests/request-photo-report.tsx"), /InlineDocumentViewerDialog/)
  assert.match(read("components/requests/request-attachments.tsx"), /InlineDocumentViewerDialog/)
})

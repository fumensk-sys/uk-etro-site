import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import type { PrismaClient } from "@prisma/client"
import { ApiError } from "../lib/api/errors"
import type { Actor } from "../lib/api/with-auth"
import {
  cleanMailDescriptionText,
  formatPremiseLabel,
  isAttachmentCopyableToRequest,
  stripMailSubjectPrefixes,
} from "../lib/mail/request-from-mail-helpers"
import { createRequestFromMail } from "../lib/mail/read/create-request"
import { createMailRoutes } from "../lib/mail/read/routes"

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")

test("stripMailSubjectPrefixes, cleanMailDescriptionText и isAttachmentCopyableToRequest", () => {
  assert.equal(stripMailSubjectPrefixes("RE: Fwd: Re[2]: Отв: Протечка в офисе 302"), "Протечка в офисе 302")
  assert.equal(stripMailSubjectPrefixes("Пересл: FW: Заявка на электрику"), "Заявка на электрику")
  assert.equal(stripMailSubjectPrefixes("RE: FW: Протечка_под_радиатором_вода_ИнтерПроект"), "Протечка под радиатором вода ИнтерПроект")
  assert.equal(stripMailSubjectPrefixes("   "), "Заявка по письму")
  assert.equal(cleanMailDescriptionText("Строка 1  \r\n\r\n\r\n\r\nСтрока 2\t\n"), "Строка 1\n\nСтрока 2")
  assert.equal(
    cleanMailDescriptionText(
      "Просим осмотреть радиатор.\n[cid:image001.png@01DB3106.BFEC70B0]\n\nFrom: Иванов И. И.\nSent: 22.12.2026\nСтарое письмо",
    ),
    "Просим осмотреть радиатор.",
  )
  assert.equal(
    cleanMailDescriptionText("Течёт кран в санузле.\n-- \nС уважением, отдел аренды"),
    "Течёт кран в санузле.",
  )
  assert.equal(
    cleanMailDescriptionText("Срочно нужен электрик.\n-----Исходное сообщение-----\nПредыдущая переписка"),
    "Срочно нужен электрик.",
  )
  assert.equal(cleanMailDescriptionText("", "RE: Замена лампы"), "Замена лампы")

  assert.equal(formatPremiseLabel({ title: "Бизнес-центр · Офис 302" }), "Бизнес-центр · Офис 302")
  assert.equal(formatPremiseLabel({ number: "302", building: { name: "Корпус 3" } }), "Корпус 3, пом. 302")
  assert.equal(formatPremiseLabel({ number: undefined, title: undefined }), "Помещение без номера")
  assert.doesNotMatch(formatPremiseLabel({ title: "Склад А" }), /undefined/)

  assert.equal(isAttachmentCopyableToRequest({ state: "STORED", scanStatus: "CLEAN", fileName: "акт.pdf", detectedType: "pdf" }), true)
  assert.equal(isAttachmentCopyableToRequest({ state: "STORED", scanStatus: "CLEAN", fileName: "смета.xlsx", detectedType: "ooxml" }), true)
  assert.equal(isAttachmentCopyableToRequest({ state: "STORED", scanStatus: "CLEAN", fileName: "фото.jpg", detectedType: "jpeg" }), true)
  assert.equal(isAttachmentCopyableToRequest({ state: "QUARANTINED", scanStatus: "INFECTED", fileName: "virus.pdf", detectedType: "pdf" }), false)
  assert.equal(isAttachmentCopyableToRequest({ state: "STORED", scanStatus: "CLEAN", fileName: "evil.svg", detectedType: "image/svg+xml" }), false)
})

test("createRequestFromMail атомарно создаёт заявку, копирует вложения, связывает с письмом/контрагентом и защищает от дублей", async () => {
  const prevUploadDir = process.env.UPLOAD_DIR
  const uploadDir = await mkdtemp(path.join(tmpdir(), "mail-create-req-"))
  process.env.UPLOAD_DIR = uploadDir

  try {
    const pdfBytes = Buffer.from("%PDF-1.4\nrequest-attachment\n")
    const pdfSha = sha(pdfBytes)
    const storageKey = `mail/${pdfSha.slice(0, 2)}/${pdfSha}`
    await mkdir(path.join(uploadDir, "mail", pdfSha.slice(0, 2)), { recursive: true })
    await writeFile(path.join(uploadDir, ...storageKey.split("/")), pdfBytes)

    let seqNumber = 1040
    const createdRequests: Array<Record<string, unknown>> = []
    const createdEvents: Array<Record<string, unknown>> = []
    const mailLinks: Array<{
      id: string
      messageId: string
      counterpartyId: string | null
      requestId: string | null
      request?: { id: string; number: number; subject: string; status: string } | null
    }> = []
    const audits: Array<{ action: string; entityId: string; after: Record<string, unknown> }> = []
    let triageStatus = "UNMATCHED"

    const attachments = [
      { id: "att-clean", fileName: "Дефектовка.pdf", detectedType: "pdf", declaredType: "application/pdf", sha256: pdfSha, state: "STORED", scanStatus: "CLEAN" },
      { id: "att-bad", fileName: "virus.pdf", detectedType: "pdf", declaredType: "application/pdf", sha256: pdfSha, state: "QUARANTINED", scanStatus: "INFECTED" },
    ]

    const db = {
      mailMessage: {
        findFirst: async ({ where }: { where: { id: string } }) => {
          if (where.id !== "m1") return null
          return {
            id: "m1",
            subject: "RE: Протечка в офисе 302",
            triageStatus,
            links: mailLinks,
            attachments: attachments.filter((item) => {
              const idsFilter = (where as Record<string, unknown>)
              void idsFilter
              return true
            }),
          }
        },
        update: async ({ data }: { data: { triageStatus: string } }) => {
          triageStatus = data.triageStatus
        },
      },
      mailBlob: {
        findUnique: async ({ where }: { where: { sha256: string } }) =>
          where.sha256 === pdfSha ? { storageKey } : null,
      },
      premise: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          where.id === "prem-1" ? { id: "prem-1", number: "302", building: { name: "Корпус 3" } } : null,
      },
      counterparty: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          where.id === "cp-1" ? { id: "cp-1" } : null,
      },
      department: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          where.id === "dept-maint" ? { id: "dept-maint", isActive: true } : null,
        findMany: async () => [{ id: "dept-maint", headId: "u-head" }],
        findFirst: async () => null,
      },
      user: {
        findUnique: async () => ({ departmentId: null }),
      },
      request: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          seqNumber += 1
          const row = {
            id: `req-${seqNumber}`,
            number: seqNumber,
            subject: data.subject as string,
            status: data.status as string,
            priority: data.priority as string,
            type: data.type as string,
            departmentId: data.departmentId as string | null,
            premiseId: data.premiseId as string | null,
            slaDeadline: data.slaDeadline as Date,
            createdAt: new Date("2026-12-14T10:00:00Z"),
            attachments: data.attachments,
          }
          createdRequests.push(row)
          return row
        },
      },
      requestEvent: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          createdEvents.push(data)
        },
      },
      mailLink: {
        findFirst: async ({ where }: { where: { messageId: string; counterpartyId?: string } }) =>
          mailLinks.find((l) => l.messageId === where.messageId && l.counterpartyId === where.counterpartyId) ?? null,
        create: async ({ data }: { data: { messageId: string; requestId?: string; counterpartyId?: string; method: string } }) => {
          const reqObj = data.requestId
            ? createdRequests.find((r) => r.id === data.requestId)
            : null
          const link = {
            id: `link-${mailLinks.length + 1}`,
            messageId: data.messageId,
            counterpartyId: data.counterpartyId ?? null,
            requestId: data.requestId ?? null,
            method: data.method,
            createdAt: new Date("2026-12-14T10:00:00Z"),
            request: reqObj
              ? { id: reqObj.id as string, number: reqObj.number as number, subject: reqObj.subject as string, status: reqObj.status as string }
              : null,
          }
          mailLinks.push(link)
          return link
        },
      },
      auditLog: {
        create: async ({ data }: { data: { action: string; entityId: string; after: Record<string, unknown> } }) => {
          audits.push(data)
        },
      },
      $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(db),
    }

    // Приводим mock findFirst так, чтобы уважал фильтр attachmentIds (where.attachments)
    const origFindFirst = db.mailMessage.findFirst
    db.mailMessage.findFirst = async (args: {
      where: { id: string }
      select?: { attachments?: { where?: { id?: { in?: string[] } } } }
    }) => {
      const base = await origFindFirst(args)
      if (!base) return null
      const wanted = args.select?.attachments?.where?.id?.in ?? []
      return {
        ...base,
        attachments: attachments.filter((att) => wanted.includes(att.id)),
      }
    }

    const officer = { id: "u-officer", role: "CONTRACT_OFFICER", firstName: "Иван", lastName: "Иванов" }
    const notified: string[] = []
    const env = { UKETRO_FEATURE_MAIL: "true", UKETRO_FEATURE_HELPDESK: "true" }

    // 1. Заражённое вложение блокируется с 409, заявка не создаётся
    await assert.rejects(
      () =>
        createRequestFromMail(
          db as unknown as PrismaClient,
          officer,
          "m1",
          {
            subject: "Протечка в офисе 302",
            description: "Просим направить сантехника.",
            counterpartyId: "cp-1",
            premiseId: "prem-1",
            category: "PLUMBING",
            departmentId: "dept-maint",
            priority: "HIGH",
            attachmentIds: ["att-bad"],
            confirmDuplicate: false,
          },
          {},
          { env, notifyAdmins: async (p) => void notified.push(p.formattedNumber) },
        ),
      (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === "ATTACHMENT_NOT_AVAILABLE",
    )
    assert.equal(createdRequests.length, 0)

    // 2. Успешное создание заявки с чистым вложением и привязкой контрагента
    const res = await createRequestFromMail(
      db as unknown as PrismaClient,
      officer,
      "m1",
      {
        subject: "Протечка в офисе 302",
        description: "Просим направить сантехника.",
        counterpartyId: "cp-1",
        premiseId: "prem-1",
        category: "PLUMBING",
        departmentId: "dept-maint",
        priority: "HIGH",
        attachmentIds: ["att-clean"],
        confirmDuplicate: false,
      },
      {},
      { env, notifyAdmins: async (p) => void notified.push(p.formattedNumber) },
    )

    assert.equal(res.request.number, 1041)
    assert.equal(res.request.formattedNumber, "№ 1041")
    assert.equal(res.request.attachmentsCopied, 1)
    assert.equal(res.counterpartyLinked, true)
    assert.equal(triageStatus, "MATCHED")
    assert.equal(createdEvents.length, 1)
    assert.equal(mailLinks.filter((l) => l.requestId === "req-1041").length, 1)
    assert.equal(mailLinks.filter((l) => l.counterpartyId === "cp-1").length, 1)
    assert.equal(audits.some((a) => a.action === "mail.create_request" && a.entityId === "m1"), true)
    assert.deepEqual(notified, ["№ 1041"])

    // Проверяем, что скопированное вложение физически сохранилось в UPLOAD_DIR с теми же байтами
    const attCreate = (createdRequests[0]?.attachments as { create: Array<{ fileUrl: string }> }).create
    const savedFilename = path.basename(attCreate[0]!.fileUrl)
    const savedBytes = await readFile(path.join(uploadDir, savedFilename))
    assert.deepEqual(savedBytes, pdfBytes)

    // 3. Повторное создание без confirmDuplicate → 409 DUPLICATE_REQUEST_CONFIRMATION_REQUIRED
    await assert.rejects(
      () =>
        createRequestFromMail(
          db as unknown as PrismaClient,
          officer,
          "m1",
          {
            subject: "Ещё одна заявка",
            description: "Дополнительные работы.",
            premiseId: "prem-1",
            category: "GENERAL",
            priority: "MEDIUM",
            attachmentIds: [],
            confirmDuplicate: false,
          },
          {},
          { env, notifyAdmins: async () => undefined },
        ),
      (err: unknown) =>
        err instanceof ApiError && err.status === 409 && err.code === "DUPLICATE_REQUEST_CONFIRMATION_REQUIRED",
    )

    // 4. С confirmDuplicate: true → создаётся вторая заявка № 1042
    const second = await createRequestFromMail(
      db as unknown as PrismaClient,
      officer,
      "m1",
      {
        subject: "Дополнительные работы по письму",
        description: "Замена крана.",
        premiseId: "prem-1",
        category: "PLUMBING",
        priority: "MEDIUM",
        attachmentIds: [],
        confirmDuplicate: true,
      },
      {},
      { env, notifyAdmins: async () => undefined },
    )
    assert.equal(second.request.number, 1042)

    // 5. RBAC через HTTP-маршрут: EMPLOYEE / TENANT / DEPT_HEAD → 404, без сессии → 401
    const actors: Record<string, Actor> = {
      employee: { id: "u-emp", role: "EMPLOYEE", email: "e@uketro.ru", firstName: "М", lastName: "М", departmentId: null, sessionId: "s1" },
      head: { id: "u-head", role: "DEPT_HEAD", email: "h@uketro.ru", firstName: "Р", lastName: "Р", departmentId: null, sessionId: "s2" },
      tenant: { id: "u-ten", role: "TENANT", email: "t@client.ru", firstName: "А", lastName: "А", departmentId: null, sessionId: "s3" },
    }
    const routes = createMailRoutes({
      env,
      client: db as unknown as PrismaClient,
      loadActor: async (request) => actors[request.headers.get("x-test-actor") ?? ""] ?? null,
    })
    const payload = JSON.stringify({
      subject: "Тест",
      description: "Описание",
      premiseId: "prem-1",
      category: "GENERAL",
      priority: "MEDIUM",
      attachmentIds: [],
    })
    const anonRes = await routes.createRequest(
      new Request("https://uketro.test/api/mail/messages/m1/create-request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
      }),
      { params: Promise.resolve({ id: "m1" }) },
    )
    assert.equal(anonRes.status, 401)
    for (const denied of ["employee", "head", "tenant"]) {
      const deniedRes = await routes.createRequest(
        new Request("https://uketro.test/api/mail/messages/m1/create-request", {
          method: "POST",
          headers: { "content-type": "application/json", "x-test-actor": denied },
          body: payload,
        }),
        { params: Promise.resolve({ id: "m1" }) },
      )
      assert.equal(deniedRes.status, 404, denied)
    }
  } finally {
    if (prevUploadDir === undefined) delete process.env.UPLOAD_DIR
    else process.env.UPLOAD_DIR = prevUploadDir
    await rm(uploadDir, { recursive: true, force: true })
  }
})

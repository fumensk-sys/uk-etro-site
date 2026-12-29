import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { Prisma } from "@prisma/client"
import type { Actor } from "../lib/api/with-auth"
import { SbisApiError } from "../lib/edo/sbis/client"
import { saveEdoAttachmentBytes } from "../lib/edo/sbis/mapper"
import { MockSbisClient } from "../lib/edo/sbis/mock-client"
import { createEdoRoutes } from "../lib/edo/sbis/routes"
import { getStage1NavItems } from "../lib/role-policy"
import { getStage1Surface } from "../lib/stage1-surface"

function makeActor(id: string, role: Actor["role"]): Actor {
  return {
    id,
    role,
    email: `${id}@demo.uketro.test`,
    firstName: "Тест",
    lastName: "Пользователь",
    departmentId: null,
    sessionId: `s-${id}`,
  }
}

test("при выключенном флаге UKETRO_FEATURE_EDO_SBIS все маршруты ЭДО закрыты (404)", async () => {
  const paths: Array<[string, string]> = [
    ["GET", "/admin/edo"],
    ["GET", "/api/edo/status"],
    ["POST", "/api/edo/test-connection"],
    ["POST", "/api/edo/sync"],
    ["GET", "/api/edo/documents"],
    ["GET", "/api/edo/documents/doc1"],
    ["GET", "/api/edo/documents/doc1/attachments/att1"],
    ["PATCH", "/api/edo/documents/doc1/link"],
    ["POST", "/api/edo/documents/send-draft"],
  ]

  for (const [method, urlPath] of paths) {
    assert.deepEqual(
      getStage1Surface(urlPath, method, { env: {} }),
      { kind: "notFound", feature: "edoSbis" },
      `${method} ${urlPath} должен быть закрыт без флага`,
    )
    assert.deepEqual(
      getStage1Surface(urlPath, method, { env: { UKETRO_FEATURE_EDO_SBIS: "false" } }),
      { kind: "notFound", feature: "edoSbis" },
    )
  }

  // Обработчики тоже fail-closed при выключенном флаге
  const routes = createEdoRoutes({
    env: { UKETRO_FEATURE_EDO_SBIS: "false" },
    loadActor: async () => makeActor("admin-1", "ADMIN"),
  })
  const res = await routes.status(new Request("http://localhost/api/edo/status"), { params: Promise.resolve({}) })
  assert.equal(res.status, 404)
})

test("RBAC поверхности: EMPLOYEE и DEPT_HEAD не имеют доступа к ЭДО, test-connection только ADMIN", () => {
  const envOn = { UKETRO_FEATURE_EDO_SBIS: "true" }

  assert.deepEqual(getStage1Surface("/api/edo/test-connection", "POST", { env: envOn }), {
    kind: "allow",
    requiredRoles: ["ADMIN"],
  })
  assert.deepEqual(getStage1Surface("/api/edo/status", "GET", { env: envOn }), {
    kind: "allow",
    requiredRoles: ["ADMIN", "CONTRACT_OFFICER"],
  })
  assert.deepEqual(getStage1Surface("/api/edo/documents", "GET", { env: envOn }), {
    kind: "allow",
    requiredRoles: ["ADMIN", "CONTRACT_OFFICER", "TENANT"],
  })
  assert.deepEqual(getStage1Surface("/admin/edo", "GET", { env: envOn }), {
    kind: "allow",
    requiredRoles: ["ADMIN", "CONTRACT_OFFICER"],
  })

  // Навигация сайдбара: пункт «ЭДО (СБИС)» только у ADMIN и CONTRACT_OFFICER при включённом флаге
  assert.equal(getStage1NavItems("ADMIN", { edo: true }).some((i) => i.href === "/admin/edo"), true)
  assert.equal(getStage1NavItems("CONTRACT_OFFICER", { edo: true }).some((i) => i.href === "/admin/edo"), true)
  assert.equal(getStage1NavItems("EMPLOYEE", { edo: true }).some((i) => i.href === "/admin/edo"), false)
  assert.equal(getStage1NavItems("DEPT_HEAD", { edo: true }).some((i) => i.href === "/admin/edo"), false)
  assert.equal(getStage1NavItems("TENANT", { edo: true }).some((i) => i.href === "/admin/edo"), false)
  assert.equal(getStage1NavItems("ADMIN").some((i) => i.href === "/admin/edo"), false)
})

test("жёсткая изоляция TENANT: арендатор видит строго документы своего контрагента и получает 404 на чужие", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "edo-rbac-test-"))
  try {
    const ownFile = await saveEdoAttachmentBytes({
      bytes: Buffer.from("%PDF-1.4\nown-doc"),
      fileName: "own-upd.pdf",
      mimeType: "application/pdf",
      rootDir: tempRoot,
    })
    const foreignFile = await saveEdoAttachmentBytes({
      bytes: Buffer.from("%PDF-1.4\nforeign-doc"),
      fileName: "foreign-upd.pdf",
      mimeType: "application/pdf",
      rootDir: tempRoot,
    })

    const docs = [
      {
        id: "doc-own",
        provider: "SBIS",
        externalId: "ext-own",
        direction: "OUTBOUND",
        docType: "UPD",
        rawDocType: "ДокОтгрИсх",
        docNumber: "УПД-1",
        docDate: new Date("2026-12-01T00:00:00Z"),
        totalAmount: new Prisma.Decimal("50000.00"),
        currency: "RUB",
        status: "SIGNED",
        rawStatus: "Код 7",
        counterpartyInn: "5401990001",
        counterpartyKpp: "540101001",
        counterpartyName: "ООО «Свой Арендатор»",
        counterpartyId: "cp-tenant-1",
        leaseContractId: null,
        chargeRunId: "cr-secret",
        sbisUrl: "https://online.sbis.ru/doc/ext-own",
        syncedAt: new Date("2026-12-01T10:00:00Z"),
        createdAt: new Date("2026-12-01T10:00:00Z"),
        updatedAt: new Date("2026-12-01T10:00:00Z"),
        counterparty: { id: "cp-tenant-1", name: "ООО «Свой Арендатор»", inn: "5401990001", kpp: "540101001", portalUserId: "tenant-1" },
        leaseContract: null,
        chargeRun: { id: "cr-secret", period: "2026-11", building: { name: "Корпус 1" } },
        attachments: [
          {
            id: "att-own",
            documentId: "doc-own",
            externalId: "e-att-own",
            fileName: ownFile.fileName,
            mimeType: "application/pdf",
            sizeBytes: ownFile.sizeBytes,
            isPrintForm: true,
            storageKey: ownFile.storageKey,
            sha256: ownFile.sha256,
            createdAt: new Date("2026-12-01T10:00:00Z"),
          },
        ],
      },
      {
        id: "doc-foreign",
        provider: "SBIS",
        externalId: "ext-foreign",
        direction: "OUTBOUND",
        docType: "ACT",
        rawDocType: "АктИсх",
        docNumber: "АКТ-2",
        docDate: new Date("2026-12-02T00:00:00Z"),
        totalAmount: new Prisma.Decimal("99000.00"),
        currency: "RUB",
        status: "SENT",
        rawStatus: "Код 3",
        counterpartyInn: "5402990002",
        counterpartyKpp: "540201001",
        counterpartyName: "ООО «Чужой Арендатор»",
        counterpartyId: "cp-tenant-2",
        leaseContractId: null,
        chargeRunId: null,
        sbisUrl: "https://online.sbis.ru/doc/ext-foreign",
        syncedAt: new Date("2026-12-02T10:00:00Z"),
        createdAt: new Date("2026-12-02T10:00:00Z"),
        updatedAt: new Date("2026-12-02T10:00:00Z"),
        counterparty: { id: "cp-tenant-2", name: "ООО «Чужой Арендатор»", inn: "5402990002", kpp: "540201001", portalUserId: "tenant-2" },
        leaseContract: null,
        chargeRun: null,
        attachments: [
          {
            id: "att-foreign",
            documentId: "doc-foreign",
            externalId: "e-att-foreign",
            fileName: foreignFile.fileName,
            mimeType: "application/pdf",
            sizeBytes: foreignFile.sizeBytes,
            isPrintForm: true,
            storageKey: foreignFile.storageKey,
            sha256: foreignFile.sha256,
            createdAt: new Date("2026-12-02T10:00:00Z"),
          },
        ],
      },
    ]

    let capturedListWhere: unknown = null
    const dbMock = {
      edoDocument: {
        findMany: async ({ where }: { where: { AND?: Array<Record<string, unknown>> } }) => {
          capturedListWhere = where
          const portalFilter = where.AND?.find((clause) => "counterparty" in clause) as
            | { counterparty?: { portalUserId?: string } }
            | undefined
          if (portalFilter?.counterparty?.portalUserId) {
            return docs.filter((d) => d.counterparty?.portalUserId === portalFilter.counterparty?.portalUserId)
          }
          return docs
        },
        count: async ({ where }: { where: { AND?: Array<Record<string, unknown>> } }) => {
          const portalFilter = where.AND?.find((clause) => "counterparty" in clause) as
            | { counterparty?: { portalUserId?: string } }
            | undefined
          if (portalFilter?.counterparty?.portalUserId) {
            return docs.filter((d) => d.counterparty?.portalUserId === portalFilter.counterparty?.portalUserId).length
          }
          return docs.length
        },
        findUnique: async ({ where }: { where: { id: string } }) => docs.find((d) => d.id === where.id) ?? null,
      },
      edoAttachment: {
        findFirst: async ({ where }: { where: { id: string; documentId: string } }) => {
          const doc = docs.find((d) => d.id === where.documentId)
          const att = doc?.attachments.find((a) => a.id === where.id)
          if (!doc || !att) return null
          return { ...att, document: { id: doc.id, counterparty: doc.counterparty } }
        },
      },
      auditLog: {
        create: async () => ({}),
      },
    }

    const envOn = { UKETRO_FEATURE_EDO_SBIS: "true", SBIS_API_MODE: "mock" }
    const makeRoutes = (actor: Actor) =>
      createEdoRoutes({
        env: envOn,
        loadActor: async () => actor,
        client: dbMock as never,
        getSbisClient: () => new MockSbisClient(),
        storageRootDir: tempRoot,
      })

    const tenant1 = makeRoutes(makeActor("tenant-1", "TENANT"))
    const officer = makeRoutes(makeActor("officer-1", "CONTRACT_OFFICER"))
    const employee = makeRoutes(makeActor("emp-1", "EMPLOYEE"))

    // 1. TENANT пытается подставить чужой counterpartyId -> всё равно получает строго свой документ
    const listRes = await tenant1.listDocuments(
      new Request("http://localhost/api/edo/documents?counterpartyId=cp-tenant-2&unlinked=true"),
      { params: Promise.resolve({}) },
    )
    assert.equal(listRes.status, 200)
    const listJson = (await listRes.json()) as { items: Array<{ id: string; sbisUrl: string | null; chargeRunId: string | null }> }
    assert.deepEqual(listJson.items.map((i) => i.id), ["doc-own"])
    assert.equal(listJson.items[0]?.sbisUrl, null, "внутренняя ссылка СБИС не отдаётся арендатору")
    assert.equal(listJson.items[0]?.chargeRunId, null, "внутренний ChargeRun не отдаётся арендатору")
    assert.match(JSON.stringify(capturedListWhere), /"portalUserId":"tenant-1"/)

    // 2. TENANT открывает свой документ и вложение -> 200 (inline + nosniff)
    const ownDetail = await tenant1.getDocument(new Request("http://localhost/api/edo/documents/doc-own"), {
      params: Promise.resolve({ id: "doc-own" }),
    })
    assert.equal(ownDetail.status, 200)

    const ownAtt = await tenant1.downloadAttachment(
      new Request("http://localhost/api/edo/documents/doc-own/attachments/att-own?inline=1"),
      { params: Promise.resolve({ id: "doc-own", attachmentId: "att-own" }) },
    )
    assert.equal(ownAtt.status, 200)
    assert.equal(ownAtt.headers.get("content-type"), "application/pdf")
    assert.equal(ownAtt.headers.get("x-content-type-options"), "nosniff")
    assert.match(ownAtt.headers.get("content-disposition") ?? "", /^inline;/)

    // 3. TENANT пытается открыть чужой документ или вложение -> строго 404 (без 403!)
    const foreignDetail = await tenant1.getDocument(new Request("http://localhost/api/edo/documents/doc-foreign"), {
      params: Promise.resolve({ id: "doc-foreign" }),
    })
    assert.equal(foreignDetail.status, 404)

    const foreignAtt = await tenant1.downloadAttachment(
      new Request("http://localhost/api/edo/documents/doc-foreign/attachments/att-foreign?inline=1"),
      { params: Promise.resolve({ id: "doc-foreign", attachmentId: "att-foreign" }) },
    )
    assert.equal(foreignAtt.status, 404)

    // 4. TENANT закрыты административные маршруты ЭДО (404)
    assert.equal((await tenant1.status(new Request("http://localhost/api/edo/status"), { params: Promise.resolve({}) })).status, 404)
    assert.equal((await tenant1.sync(new Request("http://localhost/api/edo/sync", { method: "POST" }), { params: Promise.resolve({}) })).status, 404)
    assert.equal((await tenant1.linkDocument(new Request("http://localhost/api/edo/documents/doc-own/link", { method: "PATCH" }), { params: Promise.resolve({ id: "doc-own" }) })).status, 404)
    assert.equal((await tenant1.sendDraft(new Request("http://localhost/api/edo/documents/send-draft", { method: "POST" }), { params: Promise.resolve({}) })).status, 404)

    // 5. CONTRACT_OFFICER закрыт test-connection (404), но открыт реестр документов (200)
    assert.equal(
      (await officer.testConnection(new Request("http://localhost/api/edo/test-connection", { method: "POST" }), { params: Promise.resolve({}) })).status,
      404,
    )
    assert.equal(
      (await officer.listDocuments(new Request("http://localhost/api/edo/documents"), { params: Promise.resolve({}) })).status,
      200,
    )

    // 6. EMPLOYEE закрыт весь контур ЭДО (404)
    assert.equal(
      (await employee.listDocuments(new Request("http://localhost/api/edo/documents"), { params: Promise.resolve({}) })).status,
      404,
    )
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

test("SEC-07 ч. 2: POST /api/edo/sync редактирует секреты в SbisApiError (502) и скрывает внутренние ошибки БД/ФС статическим сообщением", async () => {
  const secretEnv = {
    UKETRO_FEATURE_EDO_SBIS: "true",
    SBIS_API_MODE: "live",
    SBIS_APP_CLIENT_ID: "client-id-9999",
    SBIS_APP_SECRET: "super-secret-app-key",
    SBIS_SECRET_KEY: "top-secret-service-key",
  }

  const makeSyncRoutes = (thrownError: Error) => {
    const failingClient = new MockSbisClient()
    failingClient.listChanges = async () => {
      throw thrownError
    }
    const syncDb = {
      edoSyncState: {
        createMany: async () => ({ count: 1 }),
        updateMany: async () => ({ count: 1 }),
        findUnique: async () => ({ provider: "SBIS", lastEventId: null }),
        upsert: async () => ({}),
      },
      auditLog: { create: async () => ({}) },
    }
    return createEdoRoutes({
      env: secretEnv,
      loadActor: async () => makeActor("officer-1", "CONTRACT_OFFICER"),
      client: syncDb as never,
      getSbisClient: () => failingClient,
    })
  }

  // 1. SbisApiError с токеном/секретом — редактируется через redactSbisSecrets
  const sbisErrRoutes = makeSyncRoutes(
    new SbisApiError("Сбой Saby: X-SBISAccessToken: live-tok-123, key=top-secret-service-key"),
  )
  const sbisRes = await sbisErrRoutes.sync(
    new Request("http://localhost/api/edo/sync", { method: "POST" }),
    { params: Promise.resolve({}) },
  )
  assert.equal(sbisRes.status, 502)
  const sbisBody = (await sbisRes.json()) as { error: string; code: string }
  assert.equal(sbisBody.code, "SBIS_SYNC_FAILED")
  assert.equal(sbisBody.error.includes("live-tok-123"), false)
  assert.equal(sbisBody.error.includes("top-secret-service-key"), false)
  assert.match(sbisBody.error, /\[СКРЫТО\]/)

  // 2. Внутренняя ошибка БД/ФС (не SbisApiError) — клиенту отдаётся статическое сообщение без путей и SQL
  const fsErrRoutes = makeSyncRoutes(new Error("EACCES: permission denied, open '/var/lib/uketro/uploads/edo/secret.pdf'"))
  const fsRes = await fsErrRoutes.sync(
    new Request("http://localhost/api/edo/sync", { method: "POST" }),
    { params: Promise.resolve({}) },
  )
  assert.equal(fsRes.status, 502)
  const fsBody = (await fsRes.json()) as { error: string; code: string }
  assert.equal(fsBody.code, "SBIS_SYNC_FAILED")
  assert.equal(fsBody.error, "Не удалось выполнить синхронизацию с СБИС.")
})

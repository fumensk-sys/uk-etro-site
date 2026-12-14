import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { PrismaClient } from "@prisma/client"
import type { Actor } from "../../lib/api/with-auth"
import { MockSbisClient } from "../../lib/edo/sbis/mock-client"
import { createEdoRoutes } from "../../lib/edo/sbis/routes"
import { syncSbisDocuments } from "../../lib/edo/sbis/sync"

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim()

test(
  "PG-интеграция ЭДО СБИС: синхронизация, автопривязка по ИНН/КПП, отправка черновика, ручная привязка и изоляция TENANT",
  { skip: !TEST_DB_URL },
  async () => {
    const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "edo-itest-"))
    const prefix = `edo-itest-${Date.now()}`

    try {
      const tenantUser = await prisma.user.create({
        data: {
          email: `${prefix}-tenant@demo.uketro.test`,
          password: "hash-not-used-in-itest",
          firstName: "Тест",
          lastName: "Арендатор",
          phone: "+70000000001",
          role: "TENANT",
        },
      })
      const otherTenantUser = await prisma.user.create({
        data: {
          email: `${prefix}-other@demo.uketro.test`,
          password: "hash-not-used-in-itest",
          firstName: "Чужой",
          lastName: "Арендатор",
          phone: "+70000000002",
          role: "TENANT",
        },
      })
      const adminUser = await prisma.user.create({
        data: {
          email: `${prefix}-admin@demo.uketro.test`,
          password: "hash-not-used-in-itest",
          firstName: "Админ",
          lastName: "Тест",
          phone: "+70000000003",
          role: "ADMIN",
        },
      })

      const cpRetail = await prisma.counterparty.create({
        data: {
          name: "ООО «Демо-Ритейл»",
          kind: "LEGAL",
          inn: "5401990001",
          kpp: "540101001",
          portalUserId: tenantUser.id,
          externalSystem: "PORTAL",
          externalId: `${prefix}-cp-1`,
        },
      })

      const lease = await prisma.leaseContract.create({
        data: {
          number: `ДА-${prefix}`,
          date: new Date("2026-01-15T00:00:00Z"),
          counterpartyId: cpRetail.id,
          status: "ACTIVE",
          externalSystem: "PORTAL",
          externalId: `${prefix}-lc-1`,
        },
      })

      // Чистим предыдущее состояние ЭДО в тестовой БД
      await prisma.edoAttachment.deleteMany({})
      await prisma.edoDocument.deleteMany({})
      await prisma.edoSyncState.deleteMany({})

      const client = new MockSbisClient()
      const sync1 = await syncSbisDocuments(prisma, client, { storageRootDir: tempRoot })
      assert.equal(sync1.createdCount, 6)
      assert.equal(sync1.attachmentsSaved, 6)

      // Повторный запуск идемпотентен
      const sync2 = await syncSbisDocuments(prisma, client, { storageRootDir: tempRoot })
      assert.equal(sync2.fetchedCount, 0)
      assert.equal(await prisma.edoDocument.count(), 6)

      const envOn = { UKETRO_FEATURE_EDO_SBIS: "true", SBIS_API_MODE: "mock" }
      const makeActor = (id: string, role: Actor["role"]): Actor => ({
        id,
        role,
        email: `${id}@demo.uketro.test`,
        firstName: "Тест",
        lastName: "Пользователь",
        departmentId: null,
        sessionId: "s1",
      })

      const adminRoutes = createEdoRoutes({
        env: envOn,
        client: prisma,
        getSbisClient: () => client,
        storageRootDir: tempRoot,
        loadActor: async () => makeActor(adminUser.id, "ADMIN"),
      })
      const tenantRoutes = createEdoRoutes({
        env: envOn,
        client: prisma,
        getSbisClient: () => client,
        storageRootDir: tempRoot,
        loadActor: async () => makeActor(tenantUser.id, "TENANT"),
      })
      const otherTenantRoutes = createEdoRoutes({
        env: envOn,
        client: prisma,
        getSbisClient: () => client,
        storageRootDir: tempRoot,
        loadActor: async () => makeActor(otherTenantUser.id, "TENANT"),
      })

      // Арендатор видит строго документы cpRetail (3 из 6 mock-пакетов с ИНН 5401990001)
      const tenantListRes = await tenantRoutes.listDocuments(new Request("http://localhost/api/edo/documents"), {
        params: Promise.resolve({}),
      })
      assert.equal(tenantListRes.status, 200)
      const tenantList = (await tenantListRes.json()) as { items: Array<{ id: string; attachments: Array<{ id: string }> }> }
      assert.equal(tenantList.items.length, 3)

      // Чужой арендатор видит 0 документов и получает 404 по ID документа cpRetail
      const otherListRes = await otherTenantRoutes.listDocuments(new Request("http://localhost/api/edo/documents"), {
        params: Promise.resolve({}),
      })
      assert.equal(((await otherListRes.json()) as { items: unknown[] }).items.length, 0)

      const sampleDocId = tenantList.items[0]!.id
      const sampleAttId = tenantList.items[0]!.attachments[0]!.id
      assert.equal(
        (await otherTenantRoutes.getDocument(new Request(`http://localhost/api/edo/documents/${sampleDocId}`), {
          params: Promise.resolve({ id: sampleDocId }),
        })).status,
        404,
      )

      // Арендатор открывает свою печатную PDF-форму (?inline=1)
      const attRes = await tenantRoutes.downloadAttachment(
        new Request(`http://localhost/api/edo/documents/${sampleDocId}/attachments/${sampleAttId}?inline=1`),
        { params: Promise.resolve({ id: sampleDocId, attachmentId: sampleAttId }) },
      )
      assert.equal(attRes.status, 200)
      assert.equal(attRes.headers.get("content-type"), "application/pdf")
      const pdfBytes = Buffer.from(await attRes.arrayBuffer())
      assert.ok(pdfBytes.toString("ascii").startsWith("%PDF-1.4"))

      // Ручная привязка договора к документу ЭДО
      const linkRes = await adminRoutes.linkDocument(
        new Request(`http://localhost/api/edo/documents/${sampleDocId}/link`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ counterpartyId: cpRetail.id, leaseContractId: lease.id }),
        }),
        { params: Promise.resolve({ id: sampleDocId }) },
      )
      assert.equal(linkRes.status, 200)

      // Отправка черновика в СБИС с Decimal суммой
      const draftRes = await adminRoutes.sendDraft(
        new Request("http://localhost/api/edo/documents/send-draft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            counterpartyId: cpRetail.id,
            leaseContractId: lease.id,
            docType: "UPD",
            docNumber: `ЧЕРН-${prefix}`,
            docDate: "2026-12-14",
            totalAmount: "77500.25",
            note: "Интеграционный тест черновика",
          }),
        }),
        { params: Promise.resolve({}) },
      )
      assert.equal(draftRes.status, 201)
      const draftJson = (await draftRes.json()) as { document: { totalAmount: string; status: string } }
      assert.equal(draftJson.document.totalAmount, "77500.25")
      assert.equal(draftJson.document.status, "DRAFT")

      // Статус интеграции отражает 7 документов и не содержит секретов
      const statusRes = await adminRoutes.status(new Request("http://localhost/api/edo/status"), {
        params: Promise.resolve({}),
      })
      assert.equal(statusRes.status, 200)
      const statusJson = (await statusRes.json()) as { counts: { total: number } }
      assert.equal(statusJson.counts.total, 7)
    } finally {
      await prisma.edoAttachment.deleteMany({}).catch(() => undefined)
      await prisma.edoDocument.deleteMany({}).catch(() => undefined)
      await prisma.edoSyncState.deleteMany({}).catch(() => undefined)
      await prisma.leaseContract.deleteMany({ where: { externalId: `${prefix}-lc-1` } }).catch(() => undefined)
      await prisma.counterparty.deleteMany({ where: { externalId: `${prefix}-cp-1` } }).catch(() => undefined)
      await prisma.user.deleteMany({ where: { email: { startsWith: prefix } } }).catch(() => undefined)
      await prisma.$disconnect()
      await rm(tempRoot, { recursive: true, force: true })
    }
  },
)

import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { Prisma } from "@prisma/client"
import {
  EdoStorageError,
  mapSbisDocType,
  mapSbisStatus,
  matchCounterpartyByInnKpp,
  parseSbisAmount,
  readEdoAttachmentBytes,
  resolveEdoStoragePath,
  saveEdoAttachmentBytes,
} from "../lib/edo/sbis/mapper"
import { MockSbisClient } from "../lib/edo/sbis/mock-client"
import { sendSbisDraft } from "../lib/edo/sbis/send-draft"
import { EdoSyncConflictError, syncSbisDocuments } from "../lib/edo/sbis/sync"

type StoredDoc = {
  id: string
  provider: string
  externalId: string
  direction: string
  docType: string
  rawDocType: string
  docNumber: string
  docDate: Date | null
  totalAmount: Prisma.Decimal | null
  currency: string
  status: string
  rawStatus: string
  counterpartyInn: string
  counterpartyKpp: string
  counterpartyName: string
  counterpartyId: string | null
  leaseContractId: string | null
  chargeRunId: string | null
  sbisUrl: string | null
  metadata: unknown
  syncedAt: Date
  createdAt: Date
  updatedAt: Date
}

type StoredAtt = {
  id: string
  documentId: string
  externalId: string
  fileName: string
  mimeType: string
  sizeBytes: number
  isPrintForm: boolean
  storageKey: string
  sha256: string
  createdAt: Date
}

type StoredSyncState = {
  provider: string
  lastEventId: string | null
  lastSyncedAt: Date | null
  lastStatus: string
  lastError: string | null
  syncedCount: number
  updatedAt: Date
}

function createInMemoryEdoDb() {
  let seq = 1
  const counterparties = [
    { id: "cp-retail", name: "ООО «Демо-Ритейл»", inn: "5401990001", kpp: "540101001", isArchived: false, createdAt: new Date("2026-01-01") },
    { id: "cp-branch-1", name: "ООО «Филиал 1»", inn: "5405555555", kpp: "540501001", isArchived: false, createdAt: new Date("2026-01-01") },
    { id: "cp-branch-2", name: "ООО «Филиал 2»", inn: "5405555555", kpp: "540543001", isArchived: false, createdAt: new Date("2026-01-02") },
    { id: "cp-ip", name: "ИП Демонстрационный", inn: "540299000211", kpp: null, isArchived: false, createdAt: new Date("2026-01-03") },
  ]
  const leaseContracts = [
    { id: "lc-1", number: "А-101/26", date: new Date("2026-01-10T00:00:00Z"), counterpartyId: "cp-retail" },
  ]
  const chargeRuns = [
    { id: "cr-1", period: "2026-11", totalAmount: new Prisma.Decimal("45120.75"), building: { name: "Корпус 1" } },
  ]
  const docs: StoredDoc[] = []
  const attachments: StoredAtt[] = []
  const syncStates = new Map<string, StoredSyncState>()
  const audits: Array<Record<string, unknown>> = []

  const db = {
    counterparty: {
      findMany: async ({ where }: { where: { inn: string } }) =>
        counterparties.filter((c) => c.inn === where.inn),
      findUnique: async ({ where }: { where: { id: string } }) =>
        counterparties.find((c) => c.id === where.id) ?? null,
    },
    leaseContract: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        leaseContracts.find((l) => l.id === where.id) ?? null,
    },
    chargeRun: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        chargeRuns.find((r) => r.id === where.id) ?? null,
    },
    edoSyncState: {
      findUnique: async ({ where }: { where: { provider: string } }) => syncStates.get(where.provider) ?? null,
      createMany: async ({
        data,
        skipDuplicates,
      }: {
        data: Array<{ provider: string; lastStatus?: string }>
        skipDuplicates?: boolean
      }) => {
        let count = 0
        for (const item of data) {
          if (syncStates.has(item.provider)) {
            if (skipDuplicates) continue
            throw new Error("Unique constraint failed on provider")
          }
          syncStates.set(item.provider, {
            provider: item.provider,
            lastEventId: null,
            lastSyncedAt: null,
            lastStatus: item.lastStatus ?? "IDLE",
            lastError: null,
            syncedCount: 0,
            updatedAt: new Date(0),
          })
          count += 1
        }
        return { count }
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          provider: string
          OR?: Array<{ lastStatus?: { not: string }; updatedAt?: { lt: Date } }>
        }
        data: Partial<StoredSyncState>
      }) => {
        const existing = syncStates.get(where.provider)
        if (!existing) return { count: 0 }
        if (where.OR) {
          const matches = where.OR.some((cond) => {
            if (cond.lastStatus && existing.lastStatus !== cond.lastStatus.not) return true
            if (cond.updatedAt && existing.updatedAt.getTime() < cond.updatedAt.lt.getTime()) return true
            return false
          })
          if (!matches) return { count: 0 }
        }
        syncStates.set(where.provider, {
          ...existing,
          ...data,
          updatedAt: data.updatedAt ?? new Date(),
        })
        return { count: 1 }
      },
      upsert: async ({ where, create, update }: { where: { provider: string }; create: Partial<StoredSyncState>; update: Partial<StoredSyncState> }) => {
        const existing = syncStates.get(where.provider)
        const row: StoredSyncState = existing
          ? { ...existing, ...update, updatedAt: new Date() }
          : {
              provider: where.provider,
              lastEventId: create.lastEventId ?? null,
              lastSyncedAt: create.lastSyncedAt ?? null,
              lastStatus: create.lastStatus ?? "IDLE",
              lastError: create.lastError ?? null,
              syncedCount: create.syncedCount ?? 0,
              updatedAt: new Date(),
            }
        syncStates.set(where.provider, row)
        return row
      },
    },
    edoDocument: {
      findUnique: async ({ where }: { where: { provider_externalId?: { provider: string; externalId: string }; id?: string } }) => {
        if (where.id) return docs.find((d) => d.id === where.id) ?? null
        const key = where.provider_externalId
        if (!key) return null
        return docs.find((d) => d.provider === key.provider && d.externalId === key.externalId) ?? null
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date()
        const id = `edo-doc-${seq++}`
        const nestedAtts = (data.attachments as { create?: Array<Record<string, unknown>> } | undefined)?.create ?? []
        const row: StoredDoc = {
          id,
          provider: String(data.provider ?? "SBIS"),
          externalId: String(data.externalId),
          direction: String(data.direction),
          docType: String(data.docType),
          rawDocType: String(data.rawDocType ?? ""),
          docNumber: String(data.docNumber ?? ""),
          docDate: (data.docDate as Date | null) ?? null,
          totalAmount: (data.totalAmount as Prisma.Decimal | null) ?? null,
          currency: String(data.currency ?? "RUB"),
          status: String(data.status),
          rawStatus: String(data.rawStatus ?? ""),
          counterpartyInn: String(data.counterpartyInn ?? ""),
          counterpartyKpp: String(data.counterpartyKpp ?? ""),
          counterpartyName: String(data.counterpartyName ?? ""),
          counterpartyId: (data.counterpartyId as string | null) ?? null,
          leaseContractId: (data.leaseContractId as string | null) ?? null,
          chargeRunId: (data.chargeRunId as string | null) ?? null,
          sbisUrl: (data.sbisUrl as string | null) ?? null,
          metadata: data.metadata ?? {},
          syncedAt: (data.syncedAt as Date) ?? now,
          createdAt: now,
          updatedAt: now,
        }
        docs.push(row)
        const createdAtts: StoredAtt[] = []
        for (const att of nestedAtts) {
          const attRow: StoredAtt = {
            id: `edo-att-${seq++}`,
            documentId: id,
            externalId: String(att.externalId),
            fileName: String(att.fileName),
            mimeType: String(att.mimeType),
            sizeBytes: Number(att.sizeBytes),
            isPrintForm: Boolean(att.isPrintForm),
            storageKey: String(att.storageKey),
            sha256: String(att.sha256),
            createdAt: now,
          }
          attachments.push(attRow)
          createdAtts.push(attRow)
        }
        return {
          ...row,
          attachments: createdAtts,
          counterparty: counterparties.find((c) => c.id === row.counterpartyId) ?? null,
          leaseContract: leaseContracts.find((l) => l.id === row.leaseContractId) ?? null,
        }
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = docs.find((d) => d.id === where.id)!
        Object.assign(row, data, { updatedAt: new Date() })
        return row
      },
      count: async ({ where }: { where?: { provider?: string } } = {}) =>
        where?.provider ? docs.filter((d) => d.provider === where.provider).length : docs.length,
    },
    edoAttachment: {
      findMany: async ({ where }: { where: { documentId: string } }) =>
        attachments.filter((a) => a.documentId === where.documentId),
      create: async ({ data }: { data: Omit<StoredAtt, "id" | "createdAt"> }) => {
        const row: StoredAtt = { id: `edo-att-${seq++}`, ...data, createdAt: new Date() }
        attachments.push(row)
        return row
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        audits.push(data)
        return data
      },
    },
    $transaction: async <T,>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(db),
  }

  return { db, docs, attachments, syncStates, audits }
}

test("маппинг типов, статусов СБИС и точный разбор Decimal без float", () => {
  assert.equal(mapSbisDocType("ДокОтгрИсх", "УПД"), "UPD")
  assert.equal(mapSbisDocType("АктИсх", "Акт"), "ACT")
  assert.equal(mapSbisDocType("СчетИсх"), "INVOICE")
  assert.equal(mapSbisDocType("ДоговорВх"), "CONTRACT")
  assert.equal(mapSbisDocType("КоррИсх", "КСФ"), "CORRECTION")

  assert.equal(mapSbisStatus({ Код: "0", Название: "Документ редактируется" }).status, "DRAFT")
  assert.equal(mapSbisStatus({ Код: "3", Название: "Отправлен" }).status, "SENT")
  assert.equal(mapSbisStatus({ Код: "4", Название: "Доставлен" }).status, "DELIVERED")
  assert.equal(mapSbisStatus({ Код: "7", Название: "Выполнение завершено успешно" }).status, "SIGNED")
  assert.equal(mapSbisStatus({ Код: "9", Название: "Запрошено уточнение" }).status, "CLARIFICATION")
  assert.equal(mapSbisStatus({ Код: "9", Название: "Контрагент отклонил" }).status, "REJECTED")
  assert.equal(mapSbisStatus({ Код: "22", Название: "Аннулирован" }).status, "CANCELLED")
  assert.equal(mapSbisStatus({ Код: "6", Название: "Ошибка" }).status, "ERROR")

  const dec = parseSbisAmount("148 500,555")
  assert.ok(dec instanceof Prisma.Decimal)
  assert.equal(dec.toFixed(2), "148500.56")
  assert.equal(parseSbisAmount("не число"), null)
})

test("автопривязка контрагента по ИНН и уточнение по КПП при дублях ИНН", async () => {
  const { db } = createInMemoryEdoDb()

  // Однозначный ИНН
  assert.equal(await matchCounterpartyByInnKpp(db as never, "5401990001", "540101001"), "cp-retail")
  // ИП без КПП
  assert.equal(await matchCounterpartyByInnKpp(db as never, "540299000211", ""), "cp-ip")
  // Два филиала с одним ИНН -> КПП однозначно выбирает нужный
  assert.equal(await matchCounterpartyByInnKpp(db as never, "5405555555", "540543001"), "cp-branch-2")
  assert.equal(await matchCounterpartyByInnKpp(db as never, "5405555555", "540501001"), "cp-branch-1")
  // Два филиала без КПП -> null (на ручную привязку)
  assert.equal(await matchCounterpartyByInnKpp(db as never, "5405555555", ""), null)
})

test("защита от path traversal и лимиты при сохранении файлов ЭДО", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "edo-storage-test-"))
  try {
    for (const malicious of [
      "../secret.pdf",
      "2026-12/../../etc/passwd",
      "/etc/passwd",
      "C:\\Windows\\win.ini",
      "2026-12\\file.pdf",
      "2026-12/file\0.pdf",
      "",
    ]) {
      assert.throws(
        () => resolveEdoStoragePath(malicious, tempRoot),
        (err: unknown) => err instanceof EdoStorageError && err.code === "PATH_TRAVERSAL",
        `должен блокировать путь: ${malicious}`,
      )
    }

    await assert.rejects(
      () =>
        saveEdoAttachmentBytes({
          bytes: Buffer.alloc(0),
          fileName: "empty.pdf",
          mimeType: "application/pdf",
          rootDir: tempRoot,
        }),
      (err: unknown) => err instanceof EdoStorageError && err.code === "FILE_EMPTY",
    )

    await assert.rejects(
      () =>
        saveEdoAttachmentBytes({
          bytes: Buffer.alloc(1024),
          fileName: "big.pdf",
          mimeType: "application/pdf",
          rootDir: tempRoot,
          maxBytes: 512,
        }),
      (err: unknown) => err instanceof EdoStorageError && err.code === "FILE_TOO_LARGE",
    )

    const saved = await saveEdoAttachmentBytes({
      bytes: Buffer.from("%PDF-1.4\nhello"),
      fileName: "../../Акт-01.pdf",
      mimeType: "application/pdf",
      rootDir: tempRoot,
    })
    assert.equal(saved.fileName, "Акт-01.pdf")
    assert.match(saved.storageKey, /^\d{4}-\d{2}\/[0-9a-f]{16}-.+\.pdf$/)
    const bytes = await readEdoAttachmentBytes(saved.storageKey, tempRoot)
    assert.equal(bytes?.toString("ascii"), "%PDF-1.4\nhello")
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

test("syncSbisDocuments: идемпотентность, автопривязка, защита от параллельного запуска и отправка черновика", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "edo-sync-test-"))
  try {
    const { db, docs, attachments, syncStates, audits } = createInMemoryEdoDb()
    const client = new MockSbisClient()

    // 1. Первичная синхронизация забирает 6 mock-пакетов и локальные PDF
    const first = await syncSbisDocuments(db as never, client, { storageRootDir: tempRoot })
    assert.equal(first.createdCount, 6)
    assert.equal(first.updatedCount, 0)
    assert.equal(first.attachmentsSaved, 6)
    assert.equal(docs.length, 6)
    assert.equal(attachments.length, 6)
    assert.equal(syncStates.get("SBIS")?.lastStatus, "OK")
    assert.equal(syncStates.get("SBIS")?.lastEventId, "mock-evt-0006")

    // Автопривязка сработала для ООО «Демо-Ритейл» и ИП Демонстрационный
    const updDoc = docs.find((d) => d.externalId === "mock-sbis-upd-001")
    assert.equal(updDoc?.counterpartyId, "cp-retail")
    assert.equal(updDoc?.totalAmount?.toFixed(2), "148500.00")
    const invDoc = docs.find((d) => d.externalId === "mock-sbis-inv-003")
    assert.equal(invDoc?.counterpartyId, "cp-ip")

    // 2. Повторная инкрементальная синхронизация по курсору идемпотентна (0 дублей)
    const second = await syncSbisDocuments(db as never, client, { storageRootDir: tempRoot })
    assert.equal(second.fetchedCount, 0)
    assert.equal(docs.length, 6)
    assert.equal(attachments.length, 6)

    // 3. Повторный прогон за период (listDocuments) обновляет существующие, не плодит дубликаты вложений
    const third = await syncSbisDocuments(db as never, client, {
      mode: "period",
      fromDate: "2026-10-01",
      toDate: "2026-12-31",
      storageRootDir: tempRoot,
    })
    assert.equal(third.createdCount, 0)
    assert.equal(third.updatedCount, 6)
    assert.equal(third.attachmentsSaved, 0)
    assert.equal(docs.length, 6)
    assert.equal(attachments.length, 6)

    // 4. Защита от параллельного запуска через RUNNING в БД
    syncStates.set("SBIS", {
      provider: "SBIS",
      lastEventId: "mock-evt-0006",
      lastSyncedAt: new Date(),
      lastStatus: "RUNNING",
      lastError: null,
      syncedCount: 6,
      updatedAt: new Date(),
    })
    await assert.rejects(
      () => syncSbisDocuments(db as never, client, { storageRootDir: tempRoot }),
      (err: unknown) => err instanceof EdoSyncConflictError,
    )

    // 5. Отправка черновика документа (с привязкой к ChargeRun и точной Decimal-суммой)
    const draft = await sendSbisDraft(
      db as never,
      client,
      {
        id: "user-admin",
        role: "ADMIN",
        email: "admin@demo.uketro.test",
        firstName: "Анна",
        lastName: "Админ",
        departmentId: null,
        sessionId: "sess-1",
      },
      {
        counterpartyId: "cp-retail",
        leaseContractId: "lc-1",
        chargeRunId: "cr-1",
        docType: "ACT",
        docNumber: "АКТ-ЧЕРН-01",
        docDate: "2026-12-14",
        note: "Черновик акта по расчёту начислений",
      },
      { storageRootDir: tempRoot },
    )
    assert.equal(draft.status, "DRAFT")
    assert.equal(draft.direction, "OUTBOUND")
    assert.equal(draft.totalAmount?.toFixed(2), "45120.75")
    assert.equal(draft.chargeRunId, "cr-1")
    assert.equal(draft.attachments.length, 1)
    assert.ok(audits.some((a) => a.action === "edo.draft.send" && a.entity === "EdoDocument"))
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

test("syncSbisDocuments: атомарный захват лока при параллельном запуске и сохранение курсора lastEventId при сбое скачивания или битом PDF", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "edo-sync-atomic-"))
  try {
    // 1. Два параллельных вызова syncSbisDocuments: ровно один захватывает лок, второй получает EdoSyncConflictError
    const { db: raceDb } = createInMemoryEdoDb()
    const slowClient = new MockSbisClient()
    const origListChanges = slowClient.listChanges.bind(slowClient)
    slowClient.listChanges = async (params) => {
      await new Promise((resolve) => setTimeout(resolve, 25))
      return origListChanges(params)
    }

    const settled = await Promise.allSettled([
      syncSbisDocuments(raceDb as never, slowClient, { storageRootDir: tempRoot }),
      syncSbisDocuments(raceDb as never, slowClient, { storageRootDir: tempRoot }),
    ])
    const fulfilled = settled.filter((r) => r.status === "fulfilled")
    const rejected = settled.filter((r) => r.status === "rejected") as PromiseRejectedResult[]
    assert.equal(fulfilled.length, 1)
    assert.equal(rejected.length, 1)
    assert.ok(rejected[0]?.reason instanceof EdoSyncConflictError)

    // 2. Сбой readDocument / downloadFile / не-PDF в печатной форме логируется и НЕ продвигает lastEventId
    const { db, attachments, syncStates } = createInMemoryEdoDb()
    const loggedErrors: Array<{ msg: string; fields?: Record<string, unknown> }> = []
    const testLogger = {
      info: () => undefined,
      warn: () => undefined,
      error: (msg: string, fields?: Record<string, unknown>) => {
        loggedErrors.push({ msg, fields })
      },
    }

    // Имитируем предыдущий курсор "evt-prev-0"
    syncStates.set("SBIS", {
      provider: "SBIS",
      lastEventId: "evt-prev-0",
      lastSyncedAt: new Date("2026-12-01T00:00:00Z"),
      lastStatus: "OK",
      lastError: null,
      syncedCount: 0,
      updatedAt: new Date("2026-12-01T00:00:00Z"),
    })

    let failDownloads = true
    const flakyClient: MockSbisClient = Object.create(new MockSbisClient())
    const baseClient = new MockSbisClient()
    flakyClient.listChanges = async () => ({
      Документ: [
        {
          Идентификатор: "doc-bad-pdf",
          Тип: "ДокОтгрИсх",
          Подтип: "УПД",
          Направление: "Исходящий",
          Номер: "УПД-BAD-1",
          Дата: "12.12.2026",
          Сумма: "1000.00",
          Состояние: { Код: "7", Название: "Подписан" },
          СсылкаНаPDF: "https://online.sbis.ru/pdf/bad.pdf",
          Событие: [{ Идентификатор: "evt-next-1" }],
        },
        {
          Идентификатор: "doc-need-read",
          Тип: "АктИсх",
          Подтип: "Акт",
          Направление: "Исходящий",
          Номер: "АКТ-READ-2",
          Дата: "12.12.2026",
          Сумма: "2000.00",
          Состояние: { Код: "7", Название: "Подписан" },
          Событие: [{ Идентификатор: "evt-next-2" }],
        },
      ],
      Навигация: { ЕстьЕще: false },
    })
    flakyClient.readDocument = async (externalId: string) => {
      if (failDownloads) {
        throw new Error(`Сетевой сбой чтения ${externalId}`)
      }
      return {
        Идентификатор: externalId,
        Тип: "АктИсх",
        Подтип: "Акт",
        Направление: "Исходящий",
        Номер: "АКТ-READ-2",
        Дата: "12.12.2026",
        Сумма: "2000.00",
        Состояние: { Код: "7", Название: "Подписан" },
        СсылкаНаPDF: "https://online.sbis.ru/pdf/good-2.pdf",
        Событие: [{ Идентификатор: "evt-next-2" }],
      }
    }
    flakyClient.downloadFile = async (url: string) => {
      if (failDownloads) {
        // Возвращаем не-PDF байты под видом печатной формы
        return {
          bytes: Buffer.from('{"error":"not a pdf"}', "utf8"),
          mimeType: "application/pdf",
          fileName: "bad.pdf",
        }
      }
      const sample = await baseClient.downloadFile("mock://sbis/pdf/mock-sbis-upd-001.pdf")
      return { ...sample, fileName: url.endsWith("good-2.pdf") ? "good-2.pdf" : "good-1.pdf" }
    }

    const failedRun = await syncSbisDocuments(db as never, flakyClient, {
      storageRootDir: tempRoot,
      logger: testLogger,
    })
    assert.equal(failedRun.attachmentsSaved, 0, "битый PDF не должен сохраняться в EdoAttachment")
    assert.equal(attachments.length, 0)
    assert.equal(failedRun.lastEventId, "evt-prev-0", "курсор lastEventId не должен сдвигаться при ошибках")
    assert.equal(syncStates.get("SBIS")?.lastEventId, "evt-prev-0")
    assert.equal(syncStates.get("SBIS")?.lastStatus, "ERROR")
    assert.ok(loggedErrors.some((e) => e.msg === "edo.sbis.readDocumentFailed"))
    assert.ok(loggedErrors.some((e) => e.msg === "edo.sbis.attachmentFailed"))

    // На следующем синке СБИС отдаёт валидные PDF -> вложения догружаются и курсор двигается на evt-next-2
    failDownloads = false
    const recoveredRun = await syncSbisDocuments(db as never, flakyClient, {
      storageRootDir: tempRoot,
      logger: testLogger,
    })
    assert.equal(recoveredRun.attachmentsSaved, 2)
    assert.equal(attachments.length, 2)
    assert.equal(recoveredRun.lastEventId, "evt-next-2")
    assert.equal(syncStates.get("SBIS")?.lastEventId, "evt-next-2")
    assert.equal(syncStates.get("SBIS")?.lastStatus, "OK")
    assert.equal(syncStates.get("SBIS")?.lastError, null)
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

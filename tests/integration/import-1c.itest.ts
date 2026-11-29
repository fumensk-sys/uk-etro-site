import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import { CONTROL_GUIDS, writeControlData } from "../../scripts/migrate/lib/control-data"
import { databaseNameOf, ImportError, runImport } from "../../scripts/migrate/lib/import-db"
import { importPhotobank } from "../../scripts/migrate/lib/photobank"

// Загрузка контрольных выгрузок #14 (две вымышленные базы со всеми трудными случаями) в PostgreSQL:
// повторный запуск ничего не создаёт и не меняет, учётных записей не появляется, помещения скрыты,
// повреждённые и отсутствующие файлы — ошибки, а не «перенесено» (ТЗ 3.8.3–3.8.4).
const prisma = new PrismaClient()
const work = mkdtempSync(join(tmpdir(), "import-1c-"))
const storageRoot = join(work, "storage")
let registry = ""
const dbName = databaseNameOf(process.env.DATABASE_URL ?? "")

async function cleanup() {
  const maps = await prisma.importEntityMap.findMany({ where: { sourceCode: { in: ["1c:etro", "1c:uk"] } } })
  const premiseIds = maps.filter((m) => m.entity === "premise").map((m) => m.targetId)
  const buildingIds = maps.filter((m) => m.entity === "building").map((m) => m.targetId)
  const external = { externalId: { startsWith: "1c:" } }
  const contracts = await prisma.leaseContract.findMany({ where: external, select: { id: true } })
  const docs = await prisma.externalDocument.findMany({ where: { leaseContractId: { in: contracts.map((c) => c.id) } }, select: { fileId: true } })
  await prisma.externalDocument.deleteMany({ where: { fileId: { in: docs.map((d) => d.fileId) } } })
  await prisma.storedFile.deleteMany({ where: { id: { in: docs.map((d) => d.fileId) } } })
  await prisma.leaseContract.deleteMany({ where: external })
  await prisma.counterparty.deleteMany({ where: external })
  await prisma.premise.deleteMany({ where: { id: { in: premiseIds } } })
  await prisma.building.deleteMany({ where: { id: { in: buildingIds } } })
  await prisma.importEntityMap.deleteMany({ where: { sourceCode: { in: ["1c:etro", "1c:uk"] } } })
}

before(async () => {
  await cleanup()
  registry = writeControlData(join(work, "exports")).registryPath
})

after(async () => {
  await cleanup()
  await prisma.$disconnect()
  rmSync(work, { recursive: true, force: true })
})

test("без подтверждения имени базы запись не выполняется", async () => {
  await assert.rejects(runImport({ registry, confirm: "other_db", db: prisma, storageRoot, repoRoots: [] }), ImportError)
})

test("загрузка контрольных выгрузок и повторный запуск без дублей", async () => {
  const usersBefore = await prisma.user.count()
  const first = await runImport({ registry, confirm: dbName, db: prisma, withFiles: true, storageRoot, repoRoots: [] })
  const c = first.summary.counters
  assert.equal(c.counterparties.created, 7, "контрагенты после объединения двух баз")
  // 5, а не 4: LeaseContract уникален по (externalSystem, externalId), а не по номеру. Номер «А-1/2024»
  // встречается дважды (разные даты, арендаторы и GUID) и с 7092adc не блокирует второй договор.
  // Не загружаются: «Услуги» (не аренда), договор на неизвестное помещение и договор без контрагента.
  assert.equal(c.contracts.created, 5, "договоры аренды, которые загружаются по отчёту сверки")
  assert.ok(c.documents.created >= 1)
  assert.ok(c.documents.errors >= 2, "битый и отсутствующий файлы — ошибки")
  assert.equal(await prisma.user.count(), usersBefore, "учётные записи не создаются")

  const premises = await prisma.premise.findMany({
    where: { id: { in: (await prisma.importEntityMap.findMany({ where: { entity: "premise", sourceCode: { in: ["1c:etro", "1c:uk"] } } })).map((m) => m.targetId) } },
    select: { visibility: true, monthlyRent: true },
  })
  assert.ok(premises.length > 0)
  assert.ok(premises.every((p) => p.visibility === "HIDDEN" && p.monthlyRent === 0), "помещения скрыты из публичной выдачи")

  const documentFiles = await prisma.storedFile.findMany({ where: { purpose: { startsWith: "import:" } }, select: { visibility: true, ownerKind: true } })
  assert.ok(documentFiles.every((f) => f.visibility === "PRIVATE"), "сканы приватные")

  const second = await runImport({ registry, confirm: dbName, db: prisma, withFiles: true, storageRoot, repoRoots: [] })
  for (const [kind, k] of Object.entries(second.summary.counters)) {
    assert.equal(k.created, 0, `${kind}: повтор не создаёт`)
    assert.equal(k.updated, 0, `${kind}: повтор не меняет`)
  }
  assert.equal(await prisma.counterparty.count({ where: { externalId: { startsWith: "1c:" } } }), 7)
  const runs = await prisma.importRun.findMany({ where: { id: { in: [first.summary.runId, second.summary.runId] } }, select: { status: true } })
  assert.deepEqual(runs.map((r) => r.status), ["SUCCEEDED", "SUCCEEDED"])
})

test("фотобанк дозагружается отдельно: по GUID помещения 1С, без дублей, несопоставленные — в отчёте", async () => {
  process.env.UPLOAD_DIR = join(work, "uploads")
  const dir = join(work, "photobank")
  mkdirSync(dir, { recursive: true })
  const sharp = (await import("sharp")).default as unknown as (input: unknown) => { jpeg(): { toBuffer(): Promise<Buffer> } }
  writeFileSync(join(dir, "фасад.jpg"), await sharp({ create: { width: 64, height: 48, channels: 3, background: "#356" } }).jpeg().toBuffer())
  writeFileSync(join(dir, "Опись.csv"), `﻿ИмяФайла;Помещение;Порядок\r\nфасад.jpg;${CONTROL_GUIDS.p101};1\r\nфасад.jpg;00000000-0000-4000-8000-000000000999;2\r\nнет.jpg;${CONTROL_GUIDS.p101};3\r\n`)
  const first = await importPhotobank({ dir, confirm: dbName, db: prisma })
  assert.equal(first.created, 1)
  assert.equal(first.unmatched.length, 1, "помещения нет ни в 1С, ни на сайте")
  assert.equal(first.errors.length, 1, "файла нет в папке")
  const again = await importPhotobank({ dir, confirm: dbName, db: prisma })
  assert.deepEqual([again.created, again.unchanged], [0, 1], "повтор не дублирует фото")
  const map = await prisma.importEntityMap.findFirst({ where: { entity: "premisePhoto", sourceCode: "photobank" } })
  const photo = await prisma.premisePhoto.findUniqueOrThrow({ where: { id: map!.targetId } })
  assert.match(photo.url, /^\/api\/files\//)
  await prisma.premisePhoto.delete({ where: { id: photo.id } })
  await prisma.importEntityMap.deleteMany({ where: { entity: "premisePhoto", sourceCode: "photobank" } })
  await prisma.storedFile.deleteMany({ where: { purpose: { startsWith: "photobank" } } })
})

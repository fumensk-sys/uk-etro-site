// Дозагрузка фотобанка помещений отдельным пакетом (ТЗ 3.7.4). Новая съёмка не входит в работы.
//
// Папка пакета: файлы фото + опись (Опись.csv / Опись.xlsx) с колонками:
//   ИмяФайла  — путь внутри папки;
//   Помещение — GUID помещения из выгрузки 1С (связь через ImportEntityMap) или id помещения на сайте;
//   Порядок   — необязательно, порядок в галерее.
// Повтор не дублирует: ключ фото — помещение + SHA-256 файла. Несопоставленные строки — в отчёте
// «список несопоставленных объектов». Фото сохраняются как публичные файлы (/api/files/<id>) с уменьшенной копией;
// показ на сайте определяется видимостью помещения.
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"
import { FILE_POLICIES, fileUrl, saveFile } from "../../../lib/files"
import { prepareThumbnail } from "../../../lib/files/thumbnails"
import { escapesRoot, insideDir } from "./dataset"
import { databaseNameOf, ImportError } from "./import-db"
import { headerKey } from "./columns"
import { cellText } from "./normalize"
import { readTable } from "./readers"

export type PhotobankOptions = { dir: string; confirm: string; databaseUrl?: string; db?: PrismaClient; sourceCode?: string }
export type PhotobankResult = {
  read: number
  created: number
  unchanged: number
  unmatched: Array<{ line: number; premise: string; reason: string }>
  errors: Array<{ line: number; reason: string }>
  reportPath: string
}

const COLUMNS = { file: ["имяфайла", "файл"], premise: ["помещение", "guidпомещения", "idпомещения"], order: ["порядок", "sortorder"] }

function findInventory(dir: string): string {
  const name = readdirSync(dir).find((item) => /^опись\.(csv|xlsx)$/i.test(item))
  if (!name) throw new ImportError(`В папке ${dir} нет описи (Опись.csv или Опись.xlsx)`)
  return join(dir, name)
}

export async function importPhotobank(options: PhotobankOptions): Promise<PhotobankResult> {
  const url = options.databaseUrl ?? process.env.DATABASE_URL ?? ""
  if (databaseNameOf(url) !== options.confirm) throw new ImportError("Имя базы в DATABASE_URL не совпадает с --confirm. Запись не выполнена.")
  if (!existsSync(options.dir)) throw new ImportError(`Папка фотобанка не найдена: ${options.dir}`)
  const db = options.db ?? new PrismaClient({ datasources: { db: { url } } })
  const sourceCode = options.sourceCode ?? "photobank"
  const table = readTable(findInventory(options.dir))
  const keys = table.headers.map((header) => headerKey(header))
  const col = (names: string[]) => keys.findIndex((key) => names.includes(key))
  const [fileCol, premiseCol, orderCol] = [col(COLUMNS.file), col(COLUMNS.premise), col(COLUMNS.order)]
  if (fileCol < 0 || premiseCol < 0) throw new ImportError("В описи нужны колонки «ИмяФайла» и «Помещение»")

  const result: PhotobankResult = { read: 0, created: 0, unchanged: 0, unmatched: [], errors: [], reportPath: "" }
  try {
    for (const [index, row] of table.rows.entries()) {
      const line = table.lineNumbers?.[index] ?? index + 2
      const fileName = cellText(row[fileCol]).trim()
      const premiseRef = cellText(row[premiseCol]).trim()
      if (!fileName && !premiseRef) continue
      result.read += 1
      const premiseId = await resolvePremise(db, premiseRef)
      if (!premiseId) {
        result.unmatched.push({ line, premise: premiseRef, reason: "Помещение не найдено ни в выгрузке 1С, ни на сайте" })
        continue
      }
      const path = insideDir(options.dir, fileName)
      if (!path || escapesRoot(fileName) || !existsSync(path)) {
        result.errors.push({ line, reason: "Файл не найден в папке пакета" })
        continue
      }
      const bytes = readFileSync(path)
      const sha = createHash("sha256").update(bytes).digest("hex")
      const externalKey = `${premiseId}:${sha}`
      const known = await db.importEntityMap.findUnique({ where: { entity_sourceCode_externalKey: { entity: "premisePhoto", sourceCode, externalKey } } })
      if (known) {
        result.unchanged += 1
        continue
      }
      let stored
      try {
        stored = await saveFile({
          data: bytes,
          originalName: fileName.split(/[\\/]/).pop() ?? "photo.jpg",
          ownerKind: "premise",
          ownerId: premiseId,
          purpose: "photobank",
          uploadedById: null,
          policy: FILE_POLICIES.images,
          visibility: "PUBLIC",
        })
      } catch {
        result.errors.push({ line, reason: "Не изображение JPEG/PNG/WebP или больше 15 МБ" })
        continue
      }
      const order = orderCol >= 0 ? Number(cellText(row[orderCol])) : NaN
      const sortOrder = Number.isFinite(order) ? Math.trunc(order) : await db.premisePhoto.count({ where: { premiseId } })
      const photo = await db.premisePhoto.create({ data: { premiseId, url: fileUrl(stored.id), sortOrder }, select: { id: true } })
      await db.importEntityMap.create({ data: { entity: "premisePhoto", sourceCode, externalKey, targetId: photo.id, sourceHash: sha } })
      await prepareThumbnail(stored)
      result.created += 1
    }
  } finally {
    if (!options.db) await db.$disconnect()
  }
  result.reportPath = join(options.dir, "_Отчёт-фотобанка.json")
  writeFileSync(result.reportPath, JSON.stringify({ ...result, reportPath: undefined }, null, 2), "utf8")
  return result
}

async function resolvePremise(db: PrismaClient, ref: string): Promise<string | null> {
  if (!ref) return null
  const mappedPremise = await db.importEntityMap.findFirst({ where: { entity: "premise", externalKey: ref.toLowerCase() }, select: { targetId: true } })
  if (mappedPremise) return mappedPremise.targetId
  const direct = await db.premise.findUnique({ where: { id: ref }, select: { id: true } })
  return direct?.id ?? null
}

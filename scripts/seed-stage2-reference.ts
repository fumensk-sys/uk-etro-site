// Справочники Этапа 2: подразделения из «Структура.docx» и тарифы 2026 из уведомления о ценах.
//
//   node node_modules/tsx/dist/cli.mjs scripts/seed-stage2-reference.ts [--staff <Структура.docx|.txt>]
//        [--apply --confirm <имя базы>] [--author <email администратора>]
//
// Без --apply только печатает план. Повторный запуск ничего не дублирует и не перезаписывает ручные правки:
//  - подразделение ищется по номеру в начале названия («98 …»); найдено — не меняется, кроме пустых
//    руководителя/заместителя, которые заполняются по --staff;
//  - тариф создаётся, только если у той же области (ресурс, общий тариф) и составляющей нет тарифа,
//    пересекающегося по срокам; иначе пропускается с пометкой.
// Учётные записи не создаются: сотрудники из --staff связываются с существующими пользователями по
// фамилии и имени, не найденные — в отчёте. ФИО в репозиторий не попадают (файл Заказчика вне Git).
import { readFileSync } from "node:fs"
import { extname } from "node:path"
import { PrismaClient } from "@prisma/client"
import * as XLSX from "xlsx"
import { DEPARTMENT_SEEDS, parseStaffStructure, type StaffEntry } from "../lib/departments/structure"
import { TARIFF_SEEDS_2026 } from "../lib/billing/tariff-seeds"
import { grossUnitPrice } from "../lib/billing/tariffs"
import { databaseNameOf } from "./migrate/lib/import-db"

type Args = { staff?: string; apply: boolean; confirm?: string; author?: string }

function parseArgs(argv: string[]): Args {
  const args: Args = { apply: false }
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index]
    if (key === "--apply") args.apply = true
    else if (key === "--staff") args.staff = argv[++index]
    else if (key === "--confirm") args.confirm = argv[++index]
    else if (key === "--author") args.author = argv[++index]
    else throw new Error(`Неизвестный параметр «${key}»`)
  }
  return args
}

function readStaffText(file: string): string {
  if (extname(file).toLowerCase() !== ".docx") return readFileSync(file, "utf8")
  // DOCX — ZIP: SheetJS CFB читает ZIP без отдельной зависимости.
  const container = XLSX.CFB.read(readFileSync(file), { type: "buffer" })
  const index = container.FullPaths.findIndex((path: string) => path.replace(/\\/g, "/").endsWith("word/document.xml"))
  const entry = index >= 0 ? container.FileIndex[index] : null
  if (!entry?.content) throw new Error("В DOCX нет word/document.xml")
  const xml = Buffer.from(entry.content as Uint8Array).toString("utf8")
  return xml
    .replace(/<\/w:p>/g, "\n")
    .replace(/<w:tab\/>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
}

const db = new PrismaClient()

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.apply) {
    const name = databaseNameOf(process.env.DATABASE_URL ?? "")
    if (!name || name !== args.confirm) {
      throw new Error(`Имя базы в DATABASE_URL («${name || "не задано"}») не совпадает с --confirm «${args.confirm ?? ""}». Запись не выполнена.`)
    }
  }
  // Автор проверяется до любой записи: прерванный запуск не оставляет половину справочников.
  const author = args.author
    ? await db.user.findUnique({ where: { email: args.author }, select: { id: true, role: true } })
    : await db.user.findFirst({ where: { role: "ADMIN", isActive: true }, select: { id: true, role: true }, orderBy: { createdAt: "asc" } })
  if (args.apply && (!author || author.role !== "ADMIN")) throw new Error("Автор тарифов — активный ADMIN (--author <email>).")
  const report: string[] = [args.apply ? "Режим: запись" : "Режим: план (без --apply ничего не пишется)"]
  const staff: StaffEntry[] = []
  if (args.staff) {
    const parsed = parseStaffStructure(readStaffText(args.staff))
    staff.push(...parsed.entries)
    report.push(`Сотрудников в структуре: ${parsed.entries.length}; строк не разобрано: ${parsed.skipped.length}`)
  }

  // ---------- Подразделения ----------
  const existing = await db.department.findMany({ select: { id: true, name: true, headId: true, deputyId: true } })
  for (const seed of DEPARTMENT_SEEDS) {
    const found = existing.find((row) => row.name === seed.name || row.name.startsWith(`${seed.code} `))
    let departmentId = found?.id
    if (!found) {
      report.push(`+ подразделение «${seed.name}» (${seed.kind})`)
      if (args.apply) departmentId = (await db.department.create({ data: { name: seed.name, kind: seed.kind } })).id
    } else {
      report.push(`= подразделение «${found.name}» уже есть — не меняется`)
    }
    for (const person of staff.filter((entry) => entry.departmentCode === seed.code)) {
      const users = await db.user.findMany({
        where: { lastName: { equals: person.lastName, mode: "insensitive" }, firstName: { equals: person.firstName, mode: "insensitive" } },
        select: { id: true, departmentId: true },
      })
      const label = `${seed.code}: ${person.role === "MEMBER" ? "сотрудник" : person.role === "HEAD" ? "руководитель" : "заместитель"} (${person.position.slice(0, 60)})`
      if (users.length !== 1) {
        // ФИО в отчёт не выводятся: отчёт может попасть в журнал или чат.
        report.push(`  ? ${label}: учётная запись ${users.length === 0 ? "не найдена" : "неоднозначна"} — связать вручную`)
        continue
      }
      const user = users[0]
      if (!args.apply || !departmentId) {
        report.push(`  ~ ${label}: будет связан`)
        continue
      }
      if (!user.departmentId) await db.user.update({ where: { id: user.id }, data: { departmentId } })
      const current = await db.department.findUnique({ where: { id: departmentId }, select: { headId: true, deputyId: true } })
      if (person.role === "HEAD" && !current?.headId) await db.department.update({ where: { id: departmentId }, data: { headId: user.id } })
      if (person.role === "DEPUTY" && !current?.deputyId) await db.department.update({ where: { id: departmentId }, data: { deputyId: user.id } })
      report.push(`  ✓ ${label}`)
    }
  }

  // ---------- Тарифы 2026 ----------
  for (const seed of TARIFF_SEEDS_2026) {
    const from = new Date(`${seed.validFrom}T00:00:00Z`)
    const to = seed.validTo ? new Date(`${seed.validTo}T00:00:00Z`) : null
    const clash = await db.tariff.findFirst({
      where: {
        isCurrent: true,
        resource: seed.resource,
        buildingId: null,
        component: seed.component,
        validFrom: to ? { lte: to } : undefined,
        OR: [{ validTo: null }, { validTo: { gte: from } }],
      },
      select: { name: true },
    })
    const gross = grossUnitPrice(seed.price, seed.vatRate).toFixed(2)
    const label = `${seed.name}${seed.component ? ` [${seed.component}]` : ""} ${seed.validFrom}…${seed.validTo ?? "без срока"}: ${seed.price} без НДС / ${gross} с НДС`
    if (clash) {
      report.push(`= тариф ${label} — пропущен, пересекается с «${clash.name}»`)
      continue
    }
    report.push(`+ тариф ${label}`)
    if (!args.apply || !author) continue
    await db.tariff.create({
      data: {
        name: seed.name,
        resource: seed.resource,
        component: seed.component,
        unit: seed.unit,
        price: seed.price,
        vatRate: seed.vatRate,
        priceWithVat: gross,
        validFrom: from,
        validTo: to,
        note: "Уведомление о ценах 2026 (сид Этапа 2)",
        createdById: author.id,
      },
    })
  }
  console.log(report.join("\n"))
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())

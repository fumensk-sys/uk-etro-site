import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import * as XLSX from "xlsx"
import { CheckError, runCheck } from "../scripts/migrate/lib/check"
import { mapColumns } from "../scripts/migrate/lib/columns"
import { CONTROL, CONTROL_GUIDS, innWithChecksum, writeControlData } from "../scripts/migrate/lib/control-data"
import { insideDir, parseLinks, sniffFile } from "../scripts/migrate/lib/dataset"
import {
  addressKey,
  isValidInn,
  nameKey,
  normalizeInn,
  normalizeKey,
  normalizeKpp,
  normalizeOgrn,
  normalizePhones,
  parseDate,
  parseNumber,
} from "../scripts/migrate/lib/normalize"
import { decodeText, parseCsv } from "../scripts/migrate/lib/readers"
import { kindFromLabel } from "../scripts/migrate/lib/registry"
import { safeColumnName } from "../scripts/migrate/lib/report"

function tempDir() {
  return mkdtempSync(join(tmpdir(), "migrate-1c-"))
}

test("ИНН: контрольные суммы, ведущие нули из числовой ячейки, мусор", () => {
  const inn10 = innWithChecksum("000000001")
  const inn12 = innWithChecksum("0000000003")
  assert.equal(isValidInn(inn10), true)
  assert.equal(isValidInn(inn12), true)
  assert.equal(normalizeInn(inn10).valid, true)
  assert.equal(normalizeInn(Number(inn10)).value, inn10, "Excel теряет ведущие нули, загрузчик их возвращает")
  assert.equal(normalizeInn("0000000072").valid, false)
  assert.match(normalizeInn("0000000072").problem ?? "", /контрольной суммы/)
  assert.match(normalizeInn("12345").problem ?? "", /5 цифр/)
  assert.equal(normalizeInn("").value, null)
})

test("КПП и ОГРН", () => {
  assert.equal(normalizeKpp("000101001").valid, true)
  assert.equal(normalizeKpp("0001AB001").valid, true)
  assert.equal(normalizeKpp("00010100").valid, false)
  assert.equal(normalizeKpp("000000000").value, null, "нули — это пустой КПП")
  assert.equal(normalizeOgrn("1260000000017").valid, true)
  assert.equal(normalizeOgrn("1260000000018").valid, false)
  assert.equal(normalizeOgrn("126000000001233").valid, true, "ОГРНИП")
})

test("даты 1С, Excel и ISO; пустая дата 01.01.0001", () => {
  assert.equal(parseDate("15.01.2024").value, "2024-01-15")
  assert.equal(parseDate("15.01.2024 0:00:00").value, "2024-01-15")
  assert.equal(parseDate("2024-01-15T00:00:00").value, "2024-01-15")
  assert.equal(parseDate(45306).value, "2024-01-15")
  assert.equal(parseDate(new Date(2024, 0, 15)).value, "2024-01-15")
  assert.equal(parseDate("01.01.0001").value, null)
  assert.equal(parseDate("01.01.0001").problem, null)
  assert.equal(parseDate("31.02.2024").value, null)
  assert.ok(parseDate("завтра").problem)
})

test("числа, телефоны, ключи, наименования, адреса", () => {
  assert.equal(parseNumber("1 234,50").value, 1234.5)
  assert.ok(parseNumber("12 м2").problem)
  assert.deepEqual(normalizePhones("8 (000) 000-00-01; +7 000 000 00 02 доб. 5").values, ["+70000000001", "+70000000002"])
  assert.equal(normalizeKey("8F2B1C3E-5D4A-11EE-9F3B-00155D010203"), "8f2b1c3e-5d4a-11ee-9f3b-00155d010203")
  assert.equal(normalizeKey("00000000-0000-0000-0000-000000000000"), null, "пустая ссылка 1С")
  assert.equal(nameKey("ООО «Альфа-Тест»"), nameKey("Альфа-Тест ООО"))
  assert.equal(nameKey("Общество с ограниченной ответственностью \"Альфа-Тест\""), "альфа тест")
  assert.equal(
    addressKey("630000, Российская Федерация, г. Тестоград, ул. Заводская, д. 1"),
    addressKey("г Тестоград, улица Заводская, дом 1"),
  )
})

test("CSV: кавычки, переводы строк внутри поля, Windows-1251", () => {
  const { rows } = parseCsv('Код;Наименование\r\n1;"ООО ""Тест"";\nвторая строка"\r\n\r\n2;Б\r\n')
  assert.deepEqual(rows, [["Код", "Наименование"], ["1", 'ООО "Тест";\nвторая строка'], ["2", "Б"]])
  const cp1251 = Buffer.from([0xc0, 0xf0, 0xe5, 0xed, 0xe4, 0xe0])
  assert.equal(decodeText(cp1251, "Windows-1251"), "Аренда")
  assert.equal(decodeText(cp1251), "Аренда", "не UTF-8 без указания кодировки читается как 1251")
})

test("колонки: синонимы 1С и OData, явное соответствие, код ссылки важнее наименования", () => {
  const odata = mapColumns("contracts", ["Ref_Key", "Номер", "Дата", "Организация", "Owner_Key", "ВидДоговора", "СрокДействия"])
  assert.equal(odata.missing.length, 0)
  assert.equal(odata.fields.get("externalId"), 0)
  assert.equal(odata.fields.get("counterpartyRef"), 4)
  assert.equal(odata.fields.get("endDate"), 6)
  const list = mapColumns("contracts", ["Код", "Номер", "Дата", "Организация", "Владелец", "Владелец.Код", "Вид договора"])
  assert.equal(list.fields.get("counterpartyRef"), 5, "«Владелец.Код» вместо «Владелец» с наименованием")
  assert.deepEqual(list.unknown, ["Владелец"])
  const override = mapColumns("counterparties", ["Ссылка", "Наименование", "ИНН контрагента"], new Map([["ИНН контрагента", "ИНН"]]))
  assert.equal(override.fields.get("inn"), 2)
  const missing = mapColumns("premises", ["Ссылка", "Номер"])
  assert.deepEqual(missing.missing.map((def) => def.label), ["Здание", "Этаж", "Площадь"])
})

test("реестр: вид «Иное» с пояснением, ссылки на пакеты, путь за пределы каталога", () => {
  assert.equal(kindFromLabel("Иное", "Помещения по договорам"), "contractPremises")
  assert.equal(kindFromLabel("Фотографии"), null)
  assert.deepEqual(parseLinks("Владелец → P-011; Помещения -> p-004\n—"), [
    { field: "Владелец", packageId: "P-011" },
    { field: "Помещения", packageId: "P-004" },
  ])
  const dir = tempDir()
  try {
    assert.equal(insideDir(dir, "../секрет.xlsx"), null)
    assert.equal(insideDir(dir, "/etc/passwd"), null)
    assert.ok(insideDir(dir, "S1\\P-001_S1_Контрагенты.xlsx"))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("в сводке без ПДн нет значений из файла без строки заголовков", () => {
  assert.equal(safeColumnName("ИНН контрагента"), "ИНН контрагента")
  for (const value of ["office@alpha.example.test", "0000000019", "00000000-0000-4000-8000-000000000101"]) {
    assert.equal(safeColumnName(value), "(значение, похожее на данные)")
  }
})

test("тип файла определяется по содержимому", () => {
  assert.equal(sniffFile(Buffer.from("%PDF-1.7")), "pdf")
  assert.equal(sniffFile(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "jpeg")
  assert.equal(sniffFile(Buffer.from([0x50, 0x4b, 0x03, 0x04])), "office")
  assert.equal(sniffFile(Buffer.from([0x00, 0x01, 0x02, 0xff])), "unknown")
})

test("проверочный прогон на контрольных данных двух баз", () => {
  const dir = tempDir()
  try {
    const { registryPath } = writeControlData(join(dir, "exports"))
    const result = runCheck({ registry: registryPath, out: join(dir, "report"), repoRoot: null })
    const { summary, match } = result

    const byId = new Map(summary.packages.map((item) => [item.id, item]))
    assert.equal(byId.get("P-010")?.status, "missing")
    assert.equal(byId.get("P-009")?.status, "unsupported")
    assert.equal(byId.get("P-011")?.status, "ok", "файл без папки в реестре найден в подпапке S2")
    assert.equal(byId.get("P-001")?.recordsValid, 5, "группа, помеченный на удаление и повтор ключа не переносятся")
    assert.equal(byId.get("P-001")?.skipped.deleted, 1)
    assert.equal(byId.get("P-001")?.skipped.group, 1)
    assert.equal(byId.get("P-005")?.skipped.notRental, 1)

    const [counterparties, buildings, premises] = summary.entities
    assert.deepEqual([counterparties.records, counterparties.entities, counterparties.inTwoSources], [9, 7, 2])
    assert.deepEqual([buildings.records, buildings.entities, buildings.inTwoSources], [4, 3, 1])
    assert.deepEqual([premises.records, premises.entities, premises.inTwoSources], [6, 4, 1])

    const alpha = match.counterparties.find((entity) => entity.primary.inn === CONTROL.alpha)
    assert.deepEqual(alpha?.sources.sort(), ["1c:etro", "1c:uk"], "ИНН и КПП совпали — один контрагент")
    const gamma = match.counterparties.find((entity) => entity.primary.inn === CONTROL.gamma)
    assert.equal(gamma?.members.length, 2, "ИП объединяется по ИНН без КПП")

    const types = match.conflicts.map((conflict) => conflict.type).sort()
    assert.deepEqual(types, ["BUILDING_ADDRESS_ONLY", "INN_KPP_MISMATCH", "NAME_ONLY", "PREMISE_NUMBER"])

    assert.equal(summary.contracts.rental, 7)
    assert.equal(summary.contracts.loadable, 5)
    assert.equal(summary.contracts.withoutTenant, 1)
    assert.equal(summary.contracts.withoutPremises, 1)
    assert.deepEqual(summary.contracts.byStatus, { ACTIVE: 5, EXPIRED: 1, TERMINATED: 1 })
    assert.equal(summary.contracts.duplicateNumbers, 1)
    assert.equal(summary.contracts.sameNumberAcrossSources, 1)
    assert.equal(summary.tenants, 3)
    const terminated = match.contracts.find((item) => item.record.key === CONTROL_GUIDS.c7)
    assert.equal(terminated?.premises.length, 1, "помещение из пакета «Помещения по договорам»")

    assert.deepEqual(summary.contacts, { records: 3, afterMerge: 1, unresolved: 1 })
    assert.deepEqual(summary.agreements, { records: 2, resolved: 1 })
    assert.deepEqual(
      { ...summary.documents },
      { listed: 4, found: 3, missing: 1, unrecognized: 1, duplicates: 1, unlisted: 1, resolved: 4 },
    )
    const tenantLink = match.links.find((link) => link.kind === "contracts" && link.field === "Контрагент")
    assert.equal(tenantLink?.status, "skipped", "ссылка на помеченного на удаление контрагента")
    assert.equal(summary.errors, 1)
    assert.ok(summary.issueCodes.some((row) => row.code === "DUPLICATE_KEY"))

    const short = readFileSync(result.files.summaryMarkdown, "utf-8")
    for (const secret of [CONTROL.alpha, CONTROL.beta, "Альфа", "Тестов", "Заводская", CONTROL_GUIDS.alpha1, "example.test"]) {
      assert.equal(short.includes(secret), false, `сводка без ПДн не содержит «${secret}»`)
    }
    const full = readFileSync(result.files.fullMarkdown, "utf-8")
    assert.ok(full.includes("Бета-Тест"), "полный отчёт содержит наименования")
    const manifest = JSON.parse(readFileSync(result.files.manifest, "utf-8"))
    assert.equal(manifest.fingerprint, result.manifest.fingerprint)

    const again = runCheck({ registry: registryPath, out: join(dir, "report-2"), repoRoot: null, now: new Date(2030, 0, 1) })
    assert.equal(again.manifest.fingerprint, result.manifest.fingerprint, "те же файлы — тот же отпечаток")
    assert.deepEqual(
      again.match.conflicts.map((conflict) => conflict.id).sort(),
      match.conflicts.map((conflict) => conflict.id).sort(),
      "номера неоднозначных записей не меняются между прогонами",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("решения Заказчика из отчёта применяются при повторной проверке", () => {
  const dir = tempDir()
  try {
    const { registryPath } = writeControlData(join(dir, "exports"))
    const first = runCheck({ registry: registryPath, out: join(dir, "report"), repoRoot: null })
    const conflict = first.match.conflicts.find((item) => item.type === "NAME_ONLY")
    assert.ok(conflict)

    const workbook = XLSX.read(readFileSync(first.files.fullXlsx), { type: "buffer" })
    const sheet = workbook.Sheets["Неоднозначные"]
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null })
    const header = rows[0] as string[]
    const target = rows.findIndex((row, index) => index > 0 && row[0] === conflict.id)
    assert.ok(target > 0)
    sheet[XLSX.utils.encode_cell({ r: target, c: header.indexOf("Решение") })] = { t: "s", v: "Объединить" }
    const decisionsPath = join(dir, "решения.xlsx")
    writeFileSync(decisionsPath, XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer)

    const second = runCheck({ registry: registryPath, out: join(dir, "report-2"), decisions: decisionsPath, repoRoot: null })
    assert.equal(second.summary.entities[0].entities, 6, "два «Дельта-Тест» стали одним контрагентом")
    assert.equal(second.match.conflicts.find((item) => item.id === conflict.id)?.decision, "merge")
    assert.notEqual(second.manifest.fingerprint, first.manifest.fingerprint, "решения входят в отпечаток")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("выгрузки и отчёт внутри репозитория запрещены", () => {
  const dir = tempDir()
  try {
    const { registryPath } = writeControlData(join(dir, "exports"))
    assert.throws(() => runCheck({ registry: registryPath, out: join(dir, "report"), repoRoot: dir }), CheckError)
    assert.throws(() => runCheck({ registry: registryPath, out: join(tmpdir(), "x"), repoRoot: join(dir, "exports") }), CheckError)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

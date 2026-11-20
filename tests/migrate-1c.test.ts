import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import * as XLSX from "xlsx"
import { CheckError, runCheck } from "../scripts/migrate/lib/check"
import { mapColumns } from "../scripts/migrate/lib/columns"
import { CONTROL, CONTROL_GUIDS, innWithChecksum, writeControlData } from "../scripts/migrate/lib/control-data"
import { escapesRoot, insideDir, parseLinks, sniffFile } from "../scripts/migrate/lib/dataset"
import {
  addressKey,
  excelSerialToIso,
  isDigitlessNumber,
  isPlaceholderNumber,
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
import { decodeText, parseCsv, readRaw, readXlsxRaw, SafeReadError, UnsupportedFormatError } from "../scripts/migrate/lib/readers"
import { kindFromLabel } from "../scripts/migrate/lib/registry"
import { parseDecision, readDecisions, safeColumnName, safeColumns } from "../scripts/migrate/lib/report"

function tempDir() {
  return mkdtempSync(join(tmpdir(), "migrate-1c-"))
}

function withTimeZone(zone: string, run: () => void) {
  const previous = process.env.TZ
  process.env.TZ = zone
  try {
    run()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

function decisionsFile(path: string, rows: Array<[string, string]>) {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["ID", "Решение"], ...rows]), "Неоднозначные")
  writeFileSync(path, XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer)
}

const csv = (rows: string[][]) => "﻿" + rows.map((row) => row.join(";")).join("\r\n") + "\r\n"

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
  assert.equal(excelSerialToIso(46315), "2026-10-20")
  assert.equal(excelSerialToIso(46314.9999999), "2026-10-20", "ошибка округления не уводит на день назад")
  assert.equal(excelSerialToIso(46315.75), "2026-10-20", "время отбрасывается")
  assert.equal(excelSerialToIso(44853, true), "2026-10-20", "книга в системе дат 1904")
})

test("даты XLSX не съезжают в поясах Москвы и Новосибирска", () => {
  for (const zone of ["Europe/Moscow", "Asia/Novosibirsk", "UTC"]) {
    withTimeZone(zone, () => {
      // Ячейка как в книге Excel: серийный номер 46315 с форматом даты — это 20.10.2026
      const sheet = XLSX.utils.aoa_to_sheet([["Дата", "Сумма"], [46315, 100]])
      ;(sheet.A2 as XLSX.CellObject).z = "dd.mm.yyyy"
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, sheet, "Лист1")
      const raw = readXlsxRaw(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer)
      assert.deepEqual(raw.matrix[1], ["2026-10-20", 100], zone)

      const dir = tempDir()
      try {
        const { registryPath } = writeControlData(join(dir, "exports"))
        const result = runCheck({ registry: registryPath, out: join(dir, "report") })
        assert.equal(result.manifest.snapshotDate, "2026-10-20", `дата среза из реестра, ${zone}`)
        const c1 = result.match.contracts.find((item) => item.record.key === CONTROL_GUIDS.c1)
        assert.equal(c1?.record.date, "2024-01-15", zone)
        assert.equal(c1?.record.endDate, "2030-12-31", zone)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})

test("числа, телефоны, ключи, наименования, адреса", () => {
  assert.equal(parseNumber("1 234,50").value, 1234.5)
  assert.ok(parseNumber("12 м2").problem)
  assert.deepEqual(normalizePhones("8 (000) 000-00-01; +7 000 000 00 02 доб. 5").values, ["+70000000001", "+70000000002"])
  assert.deepEqual(normalizePhones("+7 (000) 000-00-77, доб. 123"), { values: ["+70000000077"], invalid: [] })
  assert.deepEqual(normalizePhones("8 000 000-00-01 (вн. 12), 8 000 000-00-02").values, ["+70000000001", "+70000000002"])
  assert.equal(normalizeKey("8F2B1C3E-5D4A-11EE-9F3B-00155D010203"), "8f2b1c3e-5d4a-11ee-9f3b-00155d010203")
  assert.equal(normalizeKey("00000000-0000-0000-0000-000000000000"), null, "пустая ссылка 1С")
  assert.equal(nameKey("ООО «Альфа-Тест»"), nameKey("Альфа-Тест ООО"))
  assert.equal(nameKey("Общество с ограниченной ответственностью \"Альфа-Тест\""), "альфа тест")
  assert.equal(
    addressKey("630000, Российская Федерация, г. Тестоград, ул. Заводская, д. 1"),
    addressKey("г Тестоград, улица Заводская, дом 1"),
  )
  const placeholders = ["б/н", "Б. Н.", "без номера", "Без №", "нет", "н/д", "-", "—", "0", "00", "", null]
  // Написания из перепроверки QA и похожие
  placeholders.push("б\\н", "нет номера", "пом. б/н", "N/A", "-/-", "б/номера", "0,0", "*", "?", "Н.Д.", "н/а", "номер не присвоен", "Помещение", "отсутствует")
  for (const value of placeholders) assert.equal(isPlaceholderNumber(value), true, `«${value}» — номер-заглушка`)
  for (const value of ["101", "0А", "1-2", "Б-1", "А", "x", "IX", "Склад", "пом. 5", "-1"]) assert.equal(isPlaceholderNumber(value), false, value)
  for (const value of ["А", "x", "IX", "Склад"]) assert.equal(isDigitlessNumber(value), true, value)
  for (const value of ["101", "Б-1", "пом. 5"]) assert.equal(isDigitlessNumber(value), false, value)
})

test("CSV: кавычки, переводы строк внутри поля, кодировки, незакрытая кавычка", () => {
  const { rows } = parseCsv('Код;Наименование\r\n1;"ООО ""Тест"";\nвторая строка"\r\n\r\n2;Б\r\n')
  assert.deepEqual(rows, [["Код", "Наименование"], ["1", 'ООО "Тест";\nвторая строка'], ["2", "Б"]])
  const cp1251 = Buffer.from([0xc0, 0xf0, 0xe5, 0xed, 0xe4, 0xe0])
  assert.equal(decodeText(cp1251, "Windows-1251"), "Аренда")
  assert.equal(decodeText(cp1251), "Аренда", "не UTF-8 без указания кодировки читается как 1251")
  assert.equal(decodeText(Buffer.from("Аренда;Код", "utf-8"), "Windows-1251"), "Аренда;Код", "в реестре 1251, а файл в UTF-8 без BOM")
  assert.equal(decodeText(Buffer.from("Аренда;Код", "utf16le")), "Аренда;Код", "UTF-16 без BOM")
  assert.throws(() => parseCsv('Код;Наименование\r\n1;"без конца\r\n2;Б\r\n'), (error: unknown) => {
    assert.ok(error instanceof SafeReadError)
    assert.match((error as Error).message, /строке 2/)
    return true
  })
  assert.throws(() => readRaw("выгрузка.xml"), UnsupportedFormatError, "EnterpriseData не читается, ошибка понятная")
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
    { field: "Владелец", packageId: "P-011", part: 1 },
    { field: "Помещения", packageId: "P-004", part: 2 },
  ])
  assert.deepEqual(parseLinks("Контрагент – P-001, P-011; P-021\nДоговор — P-005"), [
    { field: "Контрагент", packageId: "P-001", part: 1 },
    { field: "Контрагент", packageId: "P-011", part: 1 },
    { field: "Контрагент", packageId: "P-021", part: 2 },
    { field: "Договор", packageId: "P-005", part: 3 },
  ])
  const unparsed: number[] = []
  assert.deepEqual(parseLinks("Контрагент → P-001 (S1); Владелец (контрагент) -> P-002; нет; Помещения из P-003", unparsed), [
    { field: "Контрагент", packageId: "P-001", part: 1 },
    { field: "Владелец", packageId: "P-002", part: 2 },
  ])
  assert.deepEqual(unparsed, [4], "«Помещения из P-003» не разобрано — предупреждение с номером части, а не молчание")
  assert.equal(escapesRoot("..reports"), false, "папка «..reports» — внутри")
  assert.equal(escapesRoot(join("..", "x")), true)
  const dir = tempDir()
  try {
    assert.equal(insideDir(dir, "../секрет.xlsx"), null)
    assert.equal(insideDir(dir, "/etc/passwd"), null)
    assert.ok(insideDir(dir, "S1\\P-001_S1_Контрагенты.xlsx"))
    assert.ok(insideDir(dir, "..reports/P-001.xlsx"))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("в сводке без ПДн только известные имена колонок и имена реквизитов 1С", () => {
  assert.equal(safeColumnName("Вид договора"), "Вид договора", "известная колонка")
  assert.equal(safeColumnName("ОсновнойБанковскийСчет"), "ОсновнойБанковскийСчет", "имя реквизита 1С")
  assert.equal(safeColumnName("Parent_Key"), "Parent_Key")
  for (const value of [
    "office@alpha.example.test",
    "0000000019",
    "00000000-0000-4000-8000-000000000101",
    "+7 (000) 000-00-77",
    "Тестов Тест Тестович",
    "Тестов",
    "ООО «Альфа-Тест»",
    "г. Тестоград, ул. Заводская, д. 1",
  ]) {
    assert.equal(safeColumnName(value), null, value)
  }
  assert.equal(safeColumns(["Тестов", "ДоговорКонтрагента", "+7 (000) 000-00-77"]), "ДоговорКонтрагента и ещё 2 (имена — в полном отчёте)")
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
    const result = runCheck({ registry: registryPath, out: join(dir, "report") })
    const { summary, match } = result

    const byId = new Map(summary.packages.map((item) => [item.id, item]))
    assert.equal(byId.get("P-010")?.status, "missing")
    assert.equal(byId.get("P-009")?.status, "unsupported")
    assert.equal(byId.get("P-011")?.status, "ok", "файл без папки в реестре найден в подпапке S2")
    assert.equal(byId.get("P-008")?.status, "ok", "файл блокировки Excel ~$Опись.xlsx не мешает найти опись")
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
    for (const conflict of match.conflicts) assert.equal(conflict.sides.length, 2, "в контрольных данных каждая группа — пара")
    const building = match.conflicts.find((conflict) => conflict.type === "BUILDING_ADDRESS_ONLY")
    assert.deepEqual(
      building?.sides.map((side) => side.members.map((member) => member.key)),
      [[CONTROL_GUIDS.b2], [CONTROL_GUIDS.storeS2]],
      "«Корпус 1» обеих баз уже сопоставлен, вопрос только о «Корпус 2» и «Склад»",
    )

    assert.equal(summary.contracts.rental, 7)
    assert.equal(summary.contracts.loadable, 4)
    assert.equal(summary.contracts.withoutTenant, 1)
    assert.equal(summary.contracts.withoutPremises, 1)
    assert.deepEqual(summary.contracts.byStatus, { ACTIVE: 5, EXPIRED: 1, TERMINATED: 1 })
    assert.equal(summary.contracts.duplicateNumbers, 1)
    assert.equal(summary.contracts.blockedByNumber, 1)
    assert.equal(summary.contracts.sameNumberAcrossSources, 1)
    assert.equal(summary.tenants, 2)
    const c5 = match.contracts.find((item) => item.record.key === CONTROL_GUIDS.c5)
    assert.deepEqual([c5?.loadable, c5?.reasons], [false, ["номер договора повторяется в базе"]], "«А-1/2024» в S1 дважды: загрузится первый по дате")
    assert.equal(match.contracts.find((item) => item.record.key === CONTROL_GUIDS.c1)?.loadable, true)
    const terminated = match.contracts.find((item) => item.record.key === CONTROL_GUIDS.c7)
    assert.equal(terminated?.premises.length, 1, "помещение из пакета «Помещения по договорам»")

    assert.deepEqual(summary.contacts, { records: 3, afterMerge: 1, unresolved: 1 })
    assert.deepEqual(summary.agreements, { records: 2, resolved: 1 })
    assert.deepEqual(
      { ...summary.documents },
      { listed: 4, found: 3, missing: 1, unrecognized: 1, unreadable: 0, duplicates: 1, unlisted: 1, resolved: 4 },
    )
    const documentsReceipt = summary.receipt.find((row) => row.packageId === "P-008")
    assert.equal(documentsReceipt?.status, "Получен", "нет файла, нераспознанный и неописанный файл — пакет не принят")
    assert.match(documentsReceipt?.comment ?? "", /нет файла: 1, не распознаны: 1, без строки в описи: 1/)
    assert.equal(summary.receipt.find((row) => row.packageId === "P-003")?.status, "Принят")
    const tenantLink = match.links.find((link) => link.kind === "contracts" && link.field === "Контрагент")
    assert.equal(tenantLink?.status, "skipped", "ссылка на помеченного на удаление контрагента")
    assert.equal(summary.errors, 1)
    assert.ok(summary.issueCodes.some((row) => row.code === "DUPLICATE_KEY"))

    const short = readFileSync(result.files.summaryMarkdown, "utf-8")
    assert.equal(short.charCodeAt(0), 0xfeff, "BOM для PowerShell 5.1")
    for (const secret of [CONTROL.alpha, CONTROL.beta, "Альфа", "Тестов", "Заводская", CONTROL_GUIDS.alpha1, "example.test", "битый.pdf", "Опись"]) {
      assert.equal(short.includes(secret), false, `сводка без ПДн не содержит «${secret}»`)
    }
    const full = readFileSync(result.files.fullMarkdown, "utf-8")
    assert.ok(full.includes("Бета-Тест"), "полный отчёт содержит наименования")
    const manifest = JSON.parse(readFileSync(result.files.manifest, "utf-8"))
    assert.equal(manifest.fingerprint, result.manifest.fingerprint)

    const again = runCheck({ registry: registryPath, out: join(dir, "report-2"), now: new Date(2030, 0, 1) })
    assert.equal(again.manifest.fingerprint, result.manifest.fingerprint, "те же файлы — тот же отпечаток")
    assert.deepEqual(
      again.match.conflicts.map((conflict) => conflict.id).sort(),
      match.conflicts.map((conflict) => conflict.id).sort(),
      "номера неоднозначных записей не меняются между прогонами",
    )
    const recoded = runCheck({ registry: registryPath, out: join(dir, "report-3"), sourceCodes: { S2: "1c:uk-copy" } })
    assert.notEqual(recoded.manifest.fingerprint, result.manifest.fingerprint, "код источника входит в отпечаток")
    assert.throws(() => runCheck({ registry: registryPath, out: join(dir, "report-4"), snapshotDate: "2026-13-45" }), CheckError)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("решения Заказчика: выпадающий список, точный разбор, «Объединить» сводит только свою группу", () => {
  const dir = tempDir()
  try {
    const { registryPath } = writeControlData(join(dir, "exports"))
    const first = runCheck({ registry: registryPath, out: join(dir, "report") })
    const name = first.match.conflicts.find((item) => item.type === "NAME_ONLY")
    const building = first.match.conflicts.find((item) => item.type === "BUILDING_ADDRESS_ONLY")
    const premise = first.match.conflicts.find((item) => item.type === "PREMISE_NUMBER")
    assert.ok(name && building && premise)

    // В листе «Неоднозначные» колонка «Решение» — выпадающий список
    const zip = XLSX.CFB.read(readFileSync(first.files.fullXlsx), { type: "buffer" })
    const entries: Array<[string, { content?: unknown }]> = zip.FullPaths.map((path: string, index: number) => [path, zip.FileIndex[index]])
    const sheetXml = entries
      .filter(([path]) => /\/xl\/worksheets\/sheet\d+\.xml$/.test(path))
      .map(([, entry]) => Buffer.from(entry.content as Uint8Array).toString("utf-8"))
      .find((xml) => xml.includes("<v>Решение</v>"))
    assert.match(sheetXml ?? "", /<dataValidation type="list"[^>]*sqref="J2:J\d+"><formula1>"Объединить,Раздельно"<\/formula1>/)

    const workbook = XLSX.read(readFileSync(first.files.fullXlsx), { type: "buffer" })
    const sheet = workbook.Sheets["Неоднозначные"]
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null })
    const header = rows[0] as string[]
    const decide = (id: string, text: string) => {
      const target = rows.findIndex((row, index) => index > 0 && row[0] === id)
      assert.ok(target > 0)
      sheet[XLSX.utils.encode_cell({ r: target, c: header.indexOf("Решение") })] = { t: "s", v: text }
    }
    decide(name.id, "Объединить")
    decide(building.id, "объединить.")
    decide(premise.id, "Объединять не нужно")
    const decisionsPath = join(dir, "решения.xlsx")
    writeFileSync(decisionsPath, XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer)

    const second = runCheck({ registry: registryPath, out: join(dir, "report-2"), decisions: decisionsPath })
    assert.equal(second.summary.entities[0].entities, 6, "два «Дельта-Тест» стали одним контрагентом")
    assert.equal(second.summary.entities[1].entities, 2, "«Корпус 2» и «Склад» — одно здание, «Корпус 1» отдельно")
    const decisionsOf = (id: string) => second.match.conflicts.find((item) => item.id === id)?.sides.map((side) => side.decision)
    assert.deepEqual(decisionsOf(name.id), ["merge", null], "решение одной строки пары")
    assert.deepEqual(decisionsOf(premise.id), [null, null], "«Объединять не нужно» — не «Объединить»")
    assert.notEqual(second.manifest.fingerprint, first.manifest.fingerprint, "решения входят в отпечаток")
    const problem = second.warnings.find((warning) => warning.includes("не распознано"))
    assert.ok(problem, "нераспознанное решение отмечено")
    assert.equal(problem.includes("Объединять не нужно"), false, "текст ячейки в замечание не попадает")
    const short = readFileSync(second.files.summaryMarkdown, "utf-8")
    assert.equal(short.includes("Объединять не нужно"), false)

    assert.equal(parseDecision(" РАЗДЕЛЬНО "), "separate")
    assert.equal(parseDecision("Объединить!"), "merge")
    assert.equal(parseDecision("не объединять"), null)
    assert.equal(parseDecision("Объединить с П-1"), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("«Раздельно» важнее «Объединить», разные КПП по наименованию не сводятся", () => {
  const dir = tempDir()
  try {
    const exports = join(dir, "exports")
    mkdirSync(exports)
    const head = ["Ссылка", "Наименование", "ИНН", "КПП"]
    writeFileSync(join(exports, "P-001_S1_Контрагенты.csv"), csv([head, ["00000000-0000-4000-8000-000000000901", "ООО «Бета-Тест»", CONTROL.beta, CONTROL.kpp1]]))
    writeFileSync(
      join(exports, "P-002_S2_Контрагенты.csv"),
      csv([head, ["00000000-0000-4000-8000-000000000902", "ООО «Бета-Тест»", CONTROL.beta, CONTROL.kpp2], ["00000000-0000-4000-8000-000000000903", "Бета-Тест ООО", "", ""]]),
    )
    const first = runCheck({ dir: exports, out: join(dir, "report") })
    const inn = first.match.conflicts.filter((item) => item.type === "INN_KPP_MISMATCH")
    const names = first.match.conflicts.filter((item) => item.type === "NAME_ONLY")
    assert.equal(inn.length, 1)
    assert.equal(names.length, 1, "одна группа на наименование, а не пара с каждой записью")
    assert.deepEqual(
      names[0].sides.map((side) => side.members.map((member) => member.key)),
      [["00000000-0000-4000-8000-000000000901"], ["00000000-0000-4000-8000-000000000902"], ["00000000-0000-4000-8000-000000000903"]],
    )

    // «Объединить» для всей группы: третья сторона сводится с первой, вторую не даёт свести «Раздельно» по ИНН
    const separatePath = join(dir, "раздельно.xlsx")
    decisionsFile(separatePath, [[inn[0].id, "Раздельно"], [names[0].id, "Объединить"]])
    const second = runCheck({ dir: exports, out: join(dir, "report-2"), decisions: separatePath })
    const group = second.match.conflicts.find((item) => item.id === names[0].id)
    assert.deepEqual(group?.sides.map((side) => side.applied), [true, false, true])
    assert.match(group?.sides[1].problem ?? "", new RegExp(`Раздельно.*${inn[0].id}`))
    assert.equal(second.summary.entities[0].entities, 2, "«Бета-Тест» с разными КПП остались раздельными")
    assert.ok(second.warnings.some((warning) => warning.includes(names[0].id)))

    const mergePath = join(dir, "объединить.xlsx")
    decisionsFile(mergePath, [[names[0].id, "Объединить"]])
    const third = runCheck({ dir: exports, out: join(dir, "report-3"), decisions: mergePath })
    const kpp = third.match.conflicts.find((item) => item.id === names[0].id)?.sides[1].problem
    assert.match(kpp ?? "", /КПП/, "разные КПП сводит только решение по группе «ИНН совпал, КПП разный»")
    assert.equal(third.summary.entities[0].entities, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// Решения в строках прошлого отчёта: по колонке «Ключ» стороны
function decideByKey(reportPath: string, outPath: string, picks: Array<[string, string]>) {
  const workbook = XLSX.read(readFileSync(reportPath), { type: "buffer" })
  const sheet = workbook.Sheets["Неоднозначные"]
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null })
  const header = rows[0] as string[]
  for (const [key, text] of picks) {
    const target = rows.findIndex((row, index) => index > 0 && row[header.indexOf("Ключ")] === key)
    assert.ok(target > 0, key)
    sheet[XLSX.utils.encode_cell({ r: target, c: header.indexOf("Решение") })] = { t: "s", v: text }
  }
  writeFileSync(outPath, XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer)
}

test("неоднозначные записи — один вопрос на группу, номера-заглушки не сопоставляются", () => {
  const dir = tempDir()
  try {
    const exports = join(dir, "exports")
    mkdirSync(exports)
    const guid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
    const head = ["Ссылка", "Наименование", "ИНН", "КПП"]
    // S1: 30 одноимённых записей без ИНН и три филиала одного ИНН с разными КПП; S2: ещё 20 одноимённых
    writeFileSync(
      join(exports, "P-001_S1_Контрагенты.csv"),
      csv([
        head,
        ...Array.from({ length: 30 }, (_, index) => [guid(1000 + index), "ИП Тестов", "", ""]),
        [guid(1100), "ООО «Бета-Тест»", CONTROL.beta, "000101001"],
        [guid(1101), "ООО «Бета-Тест» филиал Север", CONTROL.beta, "000201001"],
        [guid(1102), "ООО «Бета-Тест» филиал Юг", CONTROL.beta, "000301001"],
      ]),
    )
    writeFileSync(join(exports, "P-002_S2_Контрагенты.csv"), csv([head, ...Array.from({ length: 20 }, (_, index) => [guid(2000 + index), "ИП Тестов", "", ""])]))
    const buildingHead = ["Ссылка", "Наименование", "Адрес"]
    writeFileSync(join(exports, "P-003_S1_Здания.csv"), csv([buildingHead, [guid(3000), "Корпус 1", "г. Тестоград, ул. Тестовая, д. 1"]]))
    writeFileSync(join(exports, "P-004_S2_Здания.csv"), csv([buildingHead, [guid(3001), "Корпус 1", "г. Тестоград, ул. Тестовая, д. 1"]]))
    const premiseHead = ["Ссылка", "Здание", "Номер", "Этаж", "Площадь"]
    writeFileSync(
      join(exports, "P-005_S1_Помещения.csv"),
      csv([premiseHead, ...Array.from({ length: 40 }, (_, index) => [guid(4000 + index), guid(3000), index % 2 ? "б/н" : "-", "1", "10"])]),
    )
    writeFileSync(
      join(exports, "P-006_S2_Помещения.csv"),
      csv([
        premiseHead,
        ...Array.from({ length: 5 }, (_, index) => [guid(5000 + index), guid(3001), "Б. Н.", "1", "10"]),
        [guid(5100), guid(3001), "101", "1", "20"],
        [guid(5101), guid(3001), "101", "2", "20"],
      ]),
    )
    writeFileSync(join(exports, "P-007_S1_Договоры.xml"), "<?xml version=\"1.0\"?><Message/>")

    const first = runCheck({ dir: exports, out: join(dir, "report") })
    const byType = (type: string) => first.match.conflicts.filter((item) => item.type === type)
    const [names] = byType("NAME_ONLY")
    assert.equal(byType("NAME_ONLY").length, 1, "50 одноимённых записей двух баз — один вопрос, а не 1225")
    assert.equal(names.sides.length, 50)
    assert.equal(names.sameSource, true)
    assert.equal(byType("INN_KPP_MISMATCH").length, 0, "филиалы одной базы с разными КПП — не вопрос")
    assert.equal(first.summary.counterpartyBranches, 1)
    assert.equal(byType("PREMISE_NUMBER").length, 1, "вопрос только о двух «101» базы S2")
    assert.equal(first.match.premisesWithoutNumber, 45)
    assert.equal(first.summary.entities[2].entities, 47, "«б/н» и «-» не сводятся ни между базами, ни внутри базы")
    const xml = first.summary.packages.find((item) => item.id === "P-007")
    assert.match(xml?.message ?? "", /XML/, "XML без реестра — понятная ошибка, а не молчаливый пропуск")
    assert.equal(first.summary.receipt.find((row) => row.packageId === "P-007")?.status, "Ошибка формата")
    const sheetRows = XLSX.utils.sheet_to_json(XLSX.read(readFileSync(first.files.fullXlsx), { type: "buffer" }).Sheets["Неоднозначные"])
    assert.equal(sheetRows.length, 52, "по строке на запись группы")
    assert.match(readFileSync(first.files.summaryMarkdown, "utf-8"), /номером-заглушкой[^\n]*45/)

    // Решения по сторонам: две стороны с «Объединить» сводятся, «Раздельно» и стороны без решения — нет
    const decisionsPath = join(dir, "решения.xlsx")
    const [left, right, third] = [names.sides[0].members[0].key, names.sides[35].members[0].key, names.sides[1].members[0].key]
    const premise = byType("PREMISE_NUMBER")[0]
    decideByKey(first.files.fullXlsx, decisionsPath, [
      [left, "Объединить"],
      [right, "Объединить"],
      [third, "Раздельно"],
      [premise.sides[0].members[0].key, "Объединить"],
      [premise.sides[1].members[0].key, "Раздельно"],
    ])
    const second = runCheck({ dir: exports, out: join(dir, "report-2"), decisions: decisionsPath })
    assert.equal(second.summary.entities[0].entities, 52, "53 записи, одна пара сведена")
    const decided = second.match.conflicts.find((item) => item.id === names.id)
    assert.deepEqual(
      decided?.sides.filter((side) => side.applied).map((side) => side.members[0].key),
      [left, right],
    )
    const premiseDecided = second.match.conflicts.find((item) => item.id === premise.id)
    assert.match(premiseDecided?.sides[0].problem ?? "", /другой стороны пары решение «Раздельно»/)
    assert.equal(second.summary.entities[2].entities, 47)

    // «Объединить» у одной стороны группы из трёх и более — не применяется
    const onePath = join(dir, "одно.xlsx")
    decideByKey(first.files.fullXlsx, onePath, [[left, "Объединить"]])
    const lonely = runCheck({ dir: exports, out: join(dir, "report-3"), decisions: onePath })
    assert.match(lonely.match.conflicts.find((item) => item.id === names.id)?.sides[0].problem ?? "", /только у одной стороны/)
    assert.equal(lonely.summary.entities[0].entities, 53)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// Меняет ячейку колонки column в строке записи key листа «Неоднозначные»; возвращает номер строки листа
function editDecisionRow(path: string, key: string, column: string, value: string): number {
  const workbook = XLSX.read(readFileSync(path), { type: "buffer" })
  const sheet = workbook.Sheets["Неоднозначные"]
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null })
  const header = rows[0] as string[]
  const target = rows.findIndex((row, index) => index > 0 && row[header.indexOf("Ключ")] === key)
  assert.ok(target > 0, key)
  sheet[XLSX.utils.encode_cell({ r: target, c: header.indexOf(column) })] = { t: "s", v: value }
  writeFileSync(path, XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer)
  return target + 1
}

test("заглушки в любом написании, номер без цифр только решением, сменившаяся группа названа", () => {
  const dir = tempDir()
  try {
    const exports = join(dir, "exports")
    mkdirSync(exports)
    const guid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
    const buildingHead = ["Ссылка", "Наименование", "Адрес"]
    writeFileSync(join(exports, "P-003_S1_Здания.csv"), csv([buildingHead, [guid(3000), "Корпус 1", "г. Тестоград, ул. Тестовая, д. 1"]]))
    writeFileSync(join(exports, "P-004_S2_Здания.csv"), csv([buildingHead, [guid(3001), "Корпус 1", "г. Тестоград, ул. Тестовая, д. 1"]]))
    // В здании, которое есть в обеих базах: восемь написаний заглушки, «А» и «101» в каждой базе
    const placeholders = ["б\\н", "нет номера", "пом. б/н", "N/A", "-/-", "б/номера", "0,0", "*"]
    const premises = (base: number, building: string) =>
      csv([
        ["Ссылка", "Здание", "Номер", "Этаж", "Площадь"],
        ...placeholders.map((number, index) => [guid(base + index), building, number, "1", "10"]),
        [guid(base + 50), building, "А", "1", "15"],
        [guid(base + 51), building, "101", "1", "20"],
      ])
    writeFileSync(join(exports, "P-005_S1_Помещения.csv"), premises(4000, guid(3000)))
    writeFileSync(join(exports, "P-006_S2_Помещения.csv"), premises(5000, guid(3001)))
    // Головная организация в обеих базах и филиал в S1; одноимённые без ИНН — по одной в базе
    const head = ["Ссылка", "Наименование", "ИНН", "КПП"]
    writeFileSync(
      join(exports, "P-001_S1_Контрагенты.csv"),
      csv([
        head,
        [guid(1100), "ООО «Бета-Тест»", CONTROL.beta, "000101001"],
        [guid(1101), "ООО «Бета-Тест» филиал", CONTROL.beta, "000201001"],
        [guid(1200), "ООО «Дельта-Тест»", "", ""],
      ]),
    )
    const s2 = [head, [guid(2100), "ООО «Бета-Тест»", CONTROL.beta, "000101001"], [guid(2200), "ООО «Дельта-Тест»", "", ""]]
    writeFileSync(join(exports, "P-002_S2_Контрагенты.csv"), csv(s2))

    const first = runCheck({ dir: exports, out: join(dir, "report") })
    assert.equal(first.match.premisesWithoutNumber, 16, "восемь написаний заглушки в каждой базе не сопоставляются")
    const letters = first.match.conflicts.filter((item) => item.type === "PREMISE_NUMBER")
    assert.equal(letters.length, 1, "«А» двух баз — вопрос, а не сведение без вопроса")
    assert.deepEqual(letters[0].sides.map((side) => side.members[0].key), [guid(4050), guid(5050)])
    assert.equal(first.summary.entities[2].entities, 16 + 2 + 1, "заглушки и «А» раздельно, «101» сведены")
    assert.equal(first.match.conflicts.filter((item) => item.type === "INN_KPP_MISMATCH").length, 0, "филиал S1 при головной в обеих базах — не вопрос")
    assert.equal(first.summary.counterpartyBranches, 1)
    assert.match(readFileSync(first.files.summaryMarkdown, "utf-8"), /разными КПП в одной базе[^\n]*: 1;/)
    const delta = first.match.conflicts.find((item) => item.type === "NAME_ONLY")
    assert.equal(delta?.sides.length, 2)

    // «Ключ» перепечатан: GUID заглавными буквами — тот же ключ, чужой ключ — замечание с номером строки
    const decisionsPath = join(dir, "решения.xlsx")
    decideByKey(first.files.fullXlsx, decisionsPath, [
      [guid(1200), "Объединить"],
      [guid(5050), "Объединить"],
      [guid(4050), "Раздельно"],
    ])
    const deltaRow = editDecisionRow(decisionsPath, guid(1200), "Решение", "Объединить")
    editDecisionRow(decisionsPath, guid(5050), "Ключ", guid(5050).toUpperCase())
    const foreignRow = editDecisionRow(decisionsPath, guid(4050), "Ключ", "нет-такой-записи")
    const second = runCheck({ dir: exports, out: join(dir, "report-2"), decisions: decisionsPath })
    assert.equal(second.summary.entities[0].entities, 3, "одноимённые двух баз сведены решением")
    assert.equal(second.summary.entities[2].entities, 18, "«А» сведены решением, ключ заглавными узнан")
    assert.ok(
      second.warnings.includes(
        `Группа ${letters[0].id}: в строке ${foreignRow} листа «Неоднозначные» «Источник» и «Ключ» не совпадают ни с одной записью группы, решение этой строки не применено`,
      ),
      second.warnings.join("\n"),
    )

    // В S2 появилась третья одноимённая запись: ID группы сменился, решение названо по ID и строке
    writeFileSync(join(exports, "P-002_S2_Контрагенты.csv"), csv([...s2, [guid(2201), "ООО «Дельта-Тест»", "", ""]]))
    const third = runCheck({ dir: exports, out: join(dir, "report-3"), decisions: decisionsPath })
    const grown = third.match.conflicts.find((item) => item.type === "NAME_ONLY")
    assert.equal(grown?.sides.length, 3)
    assert.notEqual(grown?.id, delta?.id)
    const note = `Решение группы ${delta?.id} (строка ${deltaRow} листа «Неоднозначные») не применено: состав группы изменился, её записи теперь в группе ${grown?.id}. Решите её заново в новом отчёте`
    assert.ok(third.warnings.includes(note), third.warnings.join("\n"))
    const summary = readFileSync(third.files.summaryMarkdown, "utf-8")
    assert.ok(summary.includes(note), "то же в замечаниях к реестру")
    assert.equal(summary.includes("Дельта"), false)
    assert.equal(third.summary.entities[0].entities, 5, "решение старой группы к новой не применено")
    assert.equal(third.summary.entities[2].entities, 18, "решение по помещениям не изменилось")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("ПДн не попадают в сводку и консоль: файл без заголовков, битый JSON, лишние значения", () => {
  const dir = tempDir()
  try {
    const exports = join(dir, "exports")
    mkdirSync(exports)
    // CSV без строки заголовков: первая строка — данные
    writeFileSync(join(exports, "P-001_S1_Контрагенты.csv"), csv([["Тестов Тест Тестович", "+7 (000) 000-00-77", "000000001"], ["Проверкин Пётр", "+7 (000) 000-00-78", "000000002"]]))
    writeFileSync(join(exports, "P-002_S1_Здания.json"), '[{"Ссылка": "секрет-из-файла", "Наименование": ')
    writeFileSync(
      join(exports, "P-003_S1_Помещения.csv"),
      csv([["Выгрузка помещений на 20.10.2026"], ["Ссылка", "Здание", "Номер", "Этаж", "Площадь"], ["00000000-0000-4000-8000-000000000401", "00000000-0000-4000-8000-000000000301", "101", "1", "50", "лишнее значение"]]),
    )
    const result = runCheck({ dir: exports, out: join(dir, "report") })
    const byId = new Map(result.summary.packages.map((item) => [item.id, item]))
    assert.equal(byId.get("P-001")?.status, "badColumns")
    assert.match(byId.get("P-001")?.message ?? "", /Не найдена строка заголовков/)
    assert.deepEqual(byId.get("P-001")?.unknownColumns, [])
    assert.equal(byId.get("P-002")?.status, "unreadable")
    assert.equal(byId.get("P-002")?.message, "Файл не читается: Неверный JSON")
    assert.ok(byId.get("P-002")?.detail, "подробности — для полного отчёта")
    assert.equal(byId.get("P-003")?.status, "ok", "строка заголовков найдена под заголовком отчёта")
    const codes = result.summary.issueCodes.map((row) => row.code)
    assert.ok(codes.includes("HEADER_NOT_FIRST"))
    assert.ok(codes.includes("EXTRA_CELLS"))

    const short = readFileSync(result.files.summaryMarkdown, "utf-8")
    const printed = [...result.warnings, short].join("\n")
    for (const secret of ["Тестов", "Проверкин", "000-00-77", "секрет-из-файла", "лишнее значение", "Выгрузка помещений"]) {
      assert.equal(printed.includes(secret), false, `сводка и замечания не содержат «${secret}»`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("выгрузки, отчёт, реестр и решения внутри репозитория запрещены, в том числе через symlink", () => {
  const dir = tempDir()
  try {
    const { registryPath } = writeControlData(join(dir, "exports"))
    const project = join(dir, "САЙТ УК ЭТРО")
    mkdirSync(join(project, "prisma"), { recursive: true })
    writeFileSync(join(project, "package.json"), "{}")
    writeFileSync(join(project, "prisma", "schema.prisma"), "")
    const refused = (options: Partial<Parameters<typeof runCheck>[0]>) =>
      assert.throws(() => runCheck({ registry: registryPath, out: join(dir, "report"), ...options }), CheckError)

    refused({ out: join(project, "..reports") })
    refused({ out: join(project, "новая", "папка") })
    refused({ out: join(process.cwd(), "_reports-test") })
    mkdirSync(join(project, "data"))
    symlinkSync(join(project, "data"), join(dir, "exports", "ссылка"), "dir")
    refused({ out: join(dir, "exports", "ссылка", "отчёт") })
    writeFileSync(join(project, "решения.xlsx"), "")
    refused({ decisions: join(project, "решения.xlsx") })
    mkdirSync(join(dir, "git-repo", ".git"), { recursive: true })
    refused({ out: join(dir, "git-repo", "отчёт") })
    refused({ repoRoots: [join(dir, "exports")] })

    assert.ok(runCheck({ registry: registryPath, out: join(dir, "report") }).files.summaryMarkdown)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("control-data не перезаписывает непустую папку без --force", () => {
  const dir = tempDir()
  try {
    writeControlData(join(dir, "control"))
    assert.throws(() => writeControlData(join(dir, "control")), CheckError)
    assert.ok(writeControlData(join(dir, "control"), { force: true }).registryPath)
    writeFileSync(join(dir, "Реестр-выгрузок.xlsx"), "")
    assert.throws(() => writeControlData(dir), CheckError, "папка с файлами Заказчика")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("readDecisions: только точные слова, номера строк вместо текста, решения по сторонам", () => {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ["ID", "Источник", "Ключ", "Решение"],
      ["К-0000000A", "", "", "Объединить"],
      ["К-0000000B", "", "", "Объединять не нужно"],
      ["к-0000000a", "", "", "Раздельно"],
      ["К-0000000C", "1c:etro", "a", "раздельно"],
      ["К-0000000C", "1c:uk", "b", "Объединить"],
      ["К-0000000C", "1c:uk", "b", "Раздельно"],
      ["К-0000000C", "1c:uk", "8F2B1C3E-5D4A-11EE-9F3B-00155D010203", "Объединить"],
      ["Тестов Тест", "", "", "Объединить"],
      ["К-0000000D", "1c:uk", "c", ""],
    ]),
    "Неоднозначные",
  )
  const { decisions, problems } = readDecisions(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer)
  assert.deepEqual([...decisions.keys()], ["К-0000000A", "К-0000000C"])
  assert.equal(decisions.get("К-0000000A")?.all, "merge")
  assert.equal(decisions.get("К-0000000A")?.mixedAll, true, "разные решения для всей группы — будет «Раздельно»")
  assert.deepEqual([...(decisions.get("К-0000000C")?.byNode ?? [])], [
    ["1c:etro|a", "separate"],
    ["1c:uk|b", "merge"],
    ["1c:uk|8f2b1c3e-5d4a-11ee-9f3b-00155d010203", "merge"],
  ])
  assert.deepEqual([...(decisions.get("К-0000000C")?.mixedNodes ?? [])], ["1c:uk|b"])
  assert.deepEqual(decisions.get("К-0000000C")?.rows.map((item) => item.row), [5, 6, 7, 8])
  assert.deepEqual(problems, [
    "Решение не распознано в строках 3 листа «Неоднозначные»: нужно ровно «Объединить» или «Раздельно»",
    "ID группы не распознан в строках 9 листа «Неоднозначные»: решение этих строк не применено, ID должен остаться как в отчёте",
  ])
})

test("ссылка по GUID на запись другой базы находится, но отмечается", () => {
  const dir = tempDir()
  try {
    const exports = join(dir, "exports")
    mkdirSync(exports)
    const guid = "00000000-0000-4000-8000-000000000911"
    writeFileSync(join(exports, "P-001_S1_Контрагенты.csv"), csv([["Ссылка", "Наименование", "ИНН", "КПП"], [guid, "ООО «Альфа-Тест»", CONTROL.alpha, CONTROL.kpp1]]))
    writeFileSync(join(exports, "P-002_S2_КонтактныеЛица.csv"), csv([["Ссылка", "Владелец", "ФИО"], ["00000000-0000-4000-8000-000000000912", guid, "Тестов Тест"]]))
    const { match } = runCheck({ dir: exports, out: join(dir, "report") })
    assert.deepEqual(match.contacts, { records: 1, afterMerge: 1, unresolved: 0 })
    const note = match.links.find((link) => link.status === "crossSource")
    assert.equal(note?.blocking, false)
    assert.equal(note?.packageId, "P-002")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

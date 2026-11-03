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
    { field: "Владелец", packageId: "P-011" },
    { field: "Помещения", packageId: "P-004" },
  ])
  assert.deepEqual(parseLinks("Контрагент – P-001, P-011; P-021\nДоговор — P-005"), [
    { field: "Контрагент", packageId: "P-001" },
    { field: "Контрагент", packageId: "P-011" },
    { field: "Контрагент", packageId: "P-021" },
    { field: "Договор", packageId: "P-005" },
  ])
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
    for (const conflict of match.conflicts) assert.equal(conflict.groups.length, 2, "каждый вопрос — о паре")
    const building = match.conflicts.find((conflict) => conflict.type === "BUILDING_ADDRESS_ONLY")
    assert.deepEqual(
      building?.groups.map((side) => side.map((member) => member.key)),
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

test("решения Заказчика по парам: выпадающий список, точный разбор, «Объединить» сводит только пару", () => {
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
    assert.equal(second.match.conflicts.find((item) => item.id === name.id)?.decision, "merge")
    assert.equal(second.match.conflicts.find((item) => item.id === premise.id)?.decision ?? null, null, "«Объединять не нужно» — не «Объединить»")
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
    assert.equal(names.length, 2, "запись без ИНН — пара с каждой из двух")

    const separatePath = join(dir, "раздельно.xlsx")
    decisionsFile(separatePath, [[inn[0].id, "Раздельно"], [names[0].id, "Объединить"], [names[1].id, "Объединить"]])
    const second = runCheck({ dir: exports, out: join(dir, "report-2"), decisions: separatePath })
    const applied = second.match.conflicts.filter((item) => item.type === "NAME_ONLY" && item.applied)
    const refused = second.match.conflicts.filter((item) => item.decisionProblem)
    assert.equal(applied.length, 1)
    assert.equal(refused.length, 1)
    assert.match(refused[0].decisionProblem ?? "", new RegExp(`Раздельно.*${inn[0].id}`))
    assert.equal(second.summary.entities[0].entities, 2, "«Бета-Тест» с разными КПП остались раздельными")
    assert.ok(second.warnings.some((warning) => warning.includes(refused[0].id)))

    const mergePath = join(dir, "объединить.xlsx")
    decisionsFile(mergePath, [[names[0].id, "Объединить"], [names[1].id, "Объединить"]])
    const third = runCheck({ dir: exports, out: join(dir, "report-3"), decisions: mergePath })
    const kpp = third.match.conflicts.find((item) => item.decisionProblem)
    assert.match(kpp?.decisionProblem ?? "", /КПП/, "разные КПП сводит только решение по паре «ИНН совпал, КПП разный»")
    assert.equal(third.summary.entities[0].entities, 2)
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

test("readDecisions: только точные слова, номера строк вместо текста", () => {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([["ID", "Решение"], ["К-1", "Объединить"], ["К-2", "Объединять не нужно"], ["К-1", "Раздельно"], ["К-3", "раздельно"]]),
    "Неоднозначные",
  )
  const { decisions, problems } = readDecisions(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer)
  assert.deepEqual([...decisions.entries()], [["К-1", "merge"], ["К-3", "separate"]])
  assert.deepEqual(problems, [
    "Решение не распознано в строках 3 листа «Неоднозначные»: нужно ровно «Объединить» или «Раздельно»",
    "К-1: в строках пары разные решения, принято первое",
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

// Контрольные данные: вымышленные выгрузки двух баз 1С и реестр к ним.
// Нужны, чтобы проверить загрузчик до получения настоящих выгрузок, и для автотестов.
// ИНН с регионом «00» не выдаются ФНС, поэтому совпасть с настоящими не могут; домен .test зарезервирован.
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import * as XLSX from "xlsx"
import { CheckError } from "./check"

const INN10 = [2, 4, 10, 3, 5, 9, 4, 6, 8]
const INN11 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8]
const INN12 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]

function checkDigit(digits: string, weights: number[]): string {
  let sum = 0
  weights.forEach((weight, index) => {
    sum += weight * Number(digits[index])
  })
  return String((sum % 11) % 10)
}

// 9 цифр → ИНН организации, 10 цифр → ИНН ИП или физлица (с верными контрольными цифрами)
export function innWithChecksum(base: string): string {
  if (/^\d{9}$/.test(base)) return base + checkDigit(base, INN10)
  if (/^\d{10}$/.test(base)) {
    const eleven = base + checkDigit(base, INN11)
    return eleven + checkDigit(eleven, INN12)
  }
  throw new Error("Нужно 9 или 10 цифр")
}

export const CONTROL = {
  alpha: innWithChecksum("000000001"),
  beta: innWithChecksum("000000002"),
  delta: innWithChecksum("000000004"),
  epsilon: innWithChecksum("000000005"),
  gamma: innWithChecksum("0000000003"),
  kpp1: "000101001",
  kpp2: "000201001",
}

const guid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`

export const CONTROL_GUIDS = {
  alpha1: guid(101),
  beta1: guid(102),
  gamma1: guid(103),
  delta1: guid(104),
  epsilon1: guid(105),
  zeta1: guid(107),
  alpha2: guid(201),
  beta2: guid(202),
  gamma2: guid(203),
  delta2: guid(204),
  b1: guid(301),
  b2: guid(302),
  b1s2: guid(311),
  storeS2: guid(312),
  p101: guid(401),
  p102: guid(402),
  p201: guid(403),
  pOrphan: guid(404),
  p201dup: guid(405),
  p101s2: guid(411),
  c1: guid(501),
  c2: guid(502),
  c3: guid(503),
  c4: guid(504),
  c5: guid(505),
  c6: guid(506),
  c7: guid(507),
  c1s2: guid(511),
  a1: guid(601),
  a2: guid(602),
  unknown: guid(999),
}

const G = CONTROL_GUIDS

// Дата как в книге Excel: серийный номер с форматом даты. Объект Date здесь не годится: SheetJS
// переводит его в серийный номер с поправкой на часовой пояс машины.
class ExcelDate {
  constructor(readonly serial: number) {}
}

const date = (year: number, month: number, day: number) =>
  new ExcelDate((Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86400000)

function worksheet(rows: unknown[][]): XLSX.WorkSheet {
  const sheet = XLSX.utils.aoa_to_sheet(rows.map((row) => row.map((value) => (value instanceof ExcelDate ? value.serial : value))))
  rows.forEach((row, r) =>
    row.forEach((value, c) => {
      if (!(value instanceof ExcelDate)) return
      const cell = sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject
      cell.t = "n"
      cell.z = "dd.mm.yyyy"
    }),
  )
  return sheet
}

function xlsx(path: string, rows: unknown[][]) {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet(rows), "Лист1")
  writeFileSync(path, XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer)
}

function csv(rows: unknown[][]): string {
  return (
    rows
      .map((row) =>
        row
          .map((value) => {
            const text = value === null || value === undefined ? "" : String(value)
            return /[;"\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
          })
          .join(";"),
      )
      .join("\r\n") + "\r\n"
  )
}

// Простейший кодировщик Windows-1251 для кириллицы и ASCII
function cp1251(text: string): Buffer {
  const bytes: number[] = []
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0x3f
    if (code < 0x80) bytes.push(code)
    else if (code >= 0x410 && code <= 0x44f) bytes.push(code - 0x410 + 0xc0)
    else if (code === 0x401) bytes.push(0xa8)
    else if (code === 0x451) bytes.push(0xb8)
    else if (code === 0xab) bytes.push(0xab)
    else if (code === 0xbb) bytes.push(0xbb)
    else bytes.push(0x3f)
  }
  return Buffer.from(bytes)
}

export type ControlDataResult = { dir: string; registryPath: string }

// Имена файлов контрольных данных совпадают с теми, что формат велит Заказчику (Реестр-выгрузок.xlsx,
// S1\P-001_S1_Контрагенты.xlsx), поэтому в непустую папку они пишутся только с force.
export function writeControlData(target: string, options: { force?: boolean } = {}): ControlDataResult {
  const dir = resolve(target)
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) throw new CheckError(`${dir} — файл, а не папка`)
    if (readdirSync(dir).length && !options.force) {
      throw new CheckError(`Папка не пуста: ${dir}. Укажите новую папку или добавьте --force (файлы контрольных данных будут перезаписаны)`)
    }
  }
  mkdirSync(dir, { recursive: true })
  const s1 = join(dir, "S1")
  const s2 = join(dir, "S2")
  const docs = join(s1, "P-008_S1_Документы")
  for (const path of [s1, s2, docs]) mkdirSync(path, { recursive: true })

  xlsx(join(s1, "P-001_S1_Контрагенты.xlsx"), [
    ["Ссылка", "Код", "Наименование", "НаименованиеПолное", "Вид", "ИНН", "КПП", "ЮрАдрес", "Телефоны", "Email", "ПометкаУдаления", "ЭтоГруппа"],
    [G.alpha1, "000000001", "ООО «Альфа-Тест»", "Общество с ограниченной ответственностью «Альфа-Тест»", "ЮрЛицо", CONTROL.alpha, CONTROL.kpp1, "г. Тестоград, ул. Контрольная, д. 1", "8 (000) 000-00-01", "office@alpha.example.test", "Нет", "Нет"],
    [G.beta1, "000000002", "ООО «Бета-Тест»", "", "ЮрЛицо", CONTROL.beta, CONTROL.kpp1, "г. Тестоград, ул. Контрольная, д. 2", "", "", "Нет", "Нет"],
    [G.gamma1, "000000003", "ИП Гаммов Г. Г.", "", "ИП", CONTROL.gamma, "", "", "", "", "Нет", "Нет"],
    [G.delta1, "000000004", "ООО «Дельта-Тест»", "", "ЮрЛицо", "", "", "", "", "", "Нет", "Нет"],
    [G.epsilon1, "000000005", "ООО «Эпсилон-Тест»", "", "ЮрЛицо", CONTROL.epsilon, CONTROL.kpp1, "", "", "", "Да", "Нет"],
    [guid(106), "000000006", "Арендаторы", "", "", "", "", "", "", "", "Нет", "Да"],
    [G.zeta1, "000000007", "ООО «Дзета-Тест»", "", "ЮрЛицо", "0000000072", CONTROL.kpp1, "", "", "", "Нет", "Нет"],
    [G.alpha1, "000000001", "ООО «Альфа-Тест» (копия)", "", "ЮрЛицо", CONTROL.alpha, CONTROL.kpp1, "", "", "", "Нет", "Нет"],
  ])
  xlsx(join(s1, "P-002_S1_КонтактныеЛица.xlsx"), [
    ["Ссылка", "Контрагент", "ФИО", "Должность", "Телефоны", "Email"],
    [guid(701), G.alpha1, "Тестов Тест Тестович", "Директор", "+7 000 000-00-02", "director@alpha.example.test"],
    [guid(702), G.unknown, "Проверкин Пётр", "Бухгалтер", "", "buh@nowhere.example.test"],
  ])
  xlsx(join(s1, "P-003_S1_Здания.xlsx"), [
    ["Ссылка", "Наименование", "Адрес", "ОбщаяПлощадь", "Этажность"],
    [G.b1, "Корпус 1", "000000, г. Тестоград, ул. Заводская, д. 1", 1200, 3],
    [G.b2, "Корпус 2", "000000, г. Тестоград, ул. Заводская, д. 1", 800, 2],
  ])
  xlsx(join(s1, "P-004_S1_Помещения.xlsx"), [
    ["Ссылка", "Здание", "Номер", "Этаж", "Площадь", "Назначение", "Занято"],
    [G.p101, G.b1, "101", 1, 50.5, "офис", "Да"],
    [G.p102, G.b1, "102", 1, 30, "офис", "Да"],
    [G.p201, G.b2, "201", 2, 70, "склад", "Да"],
    [G.pOrphan, G.unknown, "301", 3, 40, "офис", "Нет"],
    [G.p201dup, G.b2, "201", 2, 71, "склад", "Нет"],
  ])
  xlsx(join(s1, "P-005_S1_Договоры.xlsx"), [
    ["Ссылка", "Номер", "Дата", "Организация", "Контрагент", "ВидДоговора", "Помещения", "ДатаНачала", "ДатаОкончания", "ДатаРасторжения", "СуммаВМесяц"],
    [G.c1, "А-1/2024", date(2024, 1, 15), "0000000001", G.alpha1, "Аренда", `${G.p101};${G.p102}`, date(2024, 2, 1), date(2030, 12, 31), null, 120000],
    [G.c2, "А-2/2023", date(2023, 3, 1), "0000000001", G.beta1, "Аренда", G.p201, date(2023, 3, 1), date(2024, 12, 31), null, 80000],
    [G.c3, "У-5", date(2024, 5, 5), "0000000001", G.alpha1, "Услуги", "", date(2024, 5, 5), null, null, 5000],
    [G.c4, "А-3", date(2024, 6, 1), "0000000001", G.gamma1, "Аренда", G.unknown, date(2024, 6, 1), null, null, 30000],
    [G.c5, "А-1/2024", date(2024, 2, 20), "0000000001", G.gamma1, "Аренда", G.p102, date(2024, 3, 1), null, null, 25000],
    [G.c6, "А-4", date(2022, 1, 10), "0000000001", G.epsilon1, "Аренда", G.p102, date(2022, 1, 10), null, null, 10000],
    [G.c7, "А-5", date(2021, 9, 1), "0000000001", G.beta1, "Аренда", "", date(2021, 9, 1), date(2026, 8, 31), date(2025, 6, 1), 60000],
  ])
  writeFileSync(
    join(s1, "P-006_S1_ПомещенияПоДоговорам.csv"),
    "﻿" + csv([["Договор", "Помещение", "Площадь"], [G.c7, G.p201, 70]]),
  )
  xlsx(join(s1, "P-007_S1_ДопСоглашения.xlsx"), [
    ["Ссылка", "Договор", "Номер", "Дата", "Содержание", "НоваяСуммаВМесяц"],
    [G.a1, G.c1, "1", date(2025, 1, 10), "Изменение ставки", 130000],
    [G.a2, G.unknown, "2", date(2025, 2, 10), "Продление", null],
  ])
  const pdf = Buffer.from("%PDF-1.4\n% контрольный файл\n%%EOF\n", "utf-8")
  writeFileSync(join(docs, "А-1-2024.pdf"), pdf)
  writeFileSync(join(docs, "А-1-2024-копия.pdf"), pdf)
  writeFileSync(join(docs, "битый.pdf"), Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x00]))
  writeFileSync(join(docs, "лишний.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))
  // Опись открыта в Excel: рядом файл блокировки, который не должен мешать найти опись
  writeFileSync(join(docs, "~$Опись.xlsx"), Buffer.from([0x0b, 0x00, 0x54, 0x00, 0x65, 0x00]))
  xlsx(join(docs, "Опись.xlsx"), [
    ["ИмяФайла", "ВидДокумента", "Номер", "Дата", "Договор"],
    ["А-1-2024.pdf", "договор", "А-1/2024", date(2024, 1, 15), G.c1],
    ["А-1-2024-копия.pdf", "договор", "А-1/2024", date(2024, 1, 15), G.c1],
    ["битый.pdf", "акт", "1", date(2024, 2, 1), G.c2],
    ["нет-такого.pdf", "акт", "2", date(2024, 3, 1), G.c1],
  ])

  // База S2: CSV в UTF-8 и Windows-1251, свои имена колонок
  writeFileSync(
    join(s2, "P-011_S2_Контрагенты.csv"),
    "﻿" +
      csv([
        ["Ref_Key", "Description", "ЮрФизЛицо", "ИНН контрагента", "КПП"],
        [G.alpha2, "Альфа-Тест ООО", "ЮридическоеЛицо", CONTROL.alpha, CONTROL.kpp1],
        [G.beta2, "ООО \"Бета-Тест\"", "ЮридическоеЛицо", CONTROL.beta, CONTROL.kpp2],
        [G.gamma2, "ИП Гаммов Гамма Гаммович", "ФизическоеЛицо", CONTROL.gamma, ""],
        [G.delta2, "ООО «Дельта-Тест»", "ЮридическоеЛицо", CONTROL.delta, CONTROL.kpp1],
      ]),
  )
  writeFileSync(
    join(s2, "P-012_S2_КонтактныеЛица.csv"),
    cp1251(csv([["Владелец", "Фамилия", "Имя", "Отчество", "Email"], [G.alpha2, "Тестов", "Тест", "Тестович", "director@alpha.example.test"]])),
  )
  writeFileSync(
    join(s2, "P-013_S2_Здания.csv"),
    "﻿" +
      csv([
        ["Ссылка", "Наименование", "Адрес"],
        [G.b1s2, "Корпус 1", "г Тестоград, улица Заводская, дом 1"],
        [G.storeS2, "Склад", "г Тестоград, улица Заводская, дом 1"],
      ]),
  )
  writeFileSync(
    join(s2, "P-014_S2_Помещения.csv"),
    "﻿" + csv([["Ссылка", "Здание", "Номер", "Этаж", "Площадь"], [G.p101s2, G.b1s2, "101", "1", "50,5"]]),
  )
  xlsx(join(s2, "P-015_S2_Договоры.xlsx"), [
    ["Ссылка", "Номер", "Дата", "Организация", "Владелец", "ВидДоговора", "Помещения", "СрокДействия"],
    [G.c1s2, "А-1/2024", "2024-01-15", "0000000002", G.alpha2, "Аренда", G.p101s2, "31.12.2030"],
  ])

  const registry = XLSX.utils.book_new()
  const head = (title: string) => [[title], ["Контрольные данные загрузчика: все значения вымышленные."], []]
  XLSX.utils.book_append_sheet(
    registry,
    worksheet([
      ...head("Источники данных"),
      ["ID источника", "Наименование источника", "Тип источника", "Конфигурация 1С и версия (для баз 1С)", "Организация (юрлицо) в базе", "Период данных: с", "Период данных: по", "Главный источник для видов данных"],
      ["ПРИМЕР", "1С: Пример", "База 1С", "1С:Бухгалтерия предприятия 3.0", "ООО «Пример»", null, null, "Договоры, помещения"],
      ["S1", "1С: Электроагрегат (контрольная)", "База 1С", "1С:Бухгалтерия предприятия 3.0", "АО «Тест-Электро»", null, null, "Договоры, помещения"],
      ["S2", "1С: УК (контрольная)", "База 1С", "1С:Бухгалтерия предприятия 3.0", "ООО «Тест-УК»", null, null, ""],
    ]),
    "Источники",
  )
  const pkg = (id: string, source: string, kind: string, format: string, encoding: string, file: string, records: number | null, links = "", comment = "", files: number | null = null) => [
    id, source, kind, format, encoding, file, null, null, date(2026, 10, 20), records, files, null, "Ссылка (GUID)", links || "—", "", null, comment,
  ]
  XLSX.utils.book_append_sheet(
    registry,
    worksheet(
      [
        ...head("Пакеты выгрузок"),
        ["ID пакета", "ID источника", "Вид данных", "Формат", "Кодировка", "Имя файла, папки или маска", "Период данных: с", "Период данных: по", "Дата среза (на какую дату выгружено)", "Количество записей", "Количество файлов", "Размер, МБ", "Идентификатор записи", "Ссылки на другие пакеты (поле → пакет)", "Ответственный", "Дата передачи", "Комментарий Заказчика", "SHA-256 (Исполнитель)", "Статус приёма (Исполнитель)", "Прочитано записей (Исполнитель)", "Расхождение: прочитано − заявлено", "Комментарий Исполнителя"],
        ["ПРИМЕР", "S1", "Контрагенты", "XLSX", "Не применимо", "пример.xlsx", null, null, null, 1, 1, 0.1, "Ссылка (GUID)", "—", "", null, ""],
        pkg("P-001", "S1", "Контрагенты", "XLSX", "Не применимо", "S1/P-001_S1_Контрагенты.xlsx", 8),
        pkg("P-002", "S1", "Контактные лица", "XLSX", "Не применимо", "S1/P-002_S1_КонтактныеЛица.xlsx", 2),
        pkg("P-003", "S1", "Здания", "XLSX", "Не применимо", "S1/P-003_S1_Здания.xlsx", 2),
        pkg("P-004", "S1", "Помещения", "XLSX", "Не применимо", "S1/P-004_S1_Помещения.xlsx", 5),
        pkg("P-005", "S1", "Договоры", "XLSX", "Не применимо", "S1/P-005_S1_Договоры.xlsx", 7),
        pkg("P-006", "S1", "Иное", "CSV", "UTF-8", "S1/P-006_S1_ПомещенияПоДоговорам.csv", 1, "", "Помещения по договорам"),
        pkg("P-007", "S1", "Дополнительные соглашения", "XLSX", "Не применимо", "S1/P-007_S1_ДопСоглашения.xlsx", 2),
        pkg("P-008", "S1", "Документы (файлы)", "PDF", "Не применимо", "S1/P-008_S1_Документы", 4, "", "", 4),
        pkg("P-009", "S1", "Фотографии", "JPG или PNG", "Не применимо", "S1/Фото", null),
        pkg("P-010", "S1", "Договоры", "XLSX", "Не применимо", "S1/P-010_S1_ДоговорыАрхив.xlsx", 100),
        pkg("P-011", "S2", "Контрагенты", "CSV", "UTF-8", "P-011_S2_Контрагенты.csv", 4),
        pkg("P-012", "S2", "Контактные лица", "CSV", "Windows-1251", "S2/P-012_S2_КонтактныеЛица.csv", 1, "Владелец → P-011"),
        pkg("P-013", "S2", "Здания", "CSV", "UTF-8", "S2/P-013_S2_Здания.csv", 2),
        pkg("P-014", "S2", "Помещения", "CSV", "UTF-8", "S2/P-014_S2_Помещения.csv", 1),
        pkg("P-015", "S2", "Договоры", "XLSX", "Не применимо", "S2/P-015_S2_Договоры.xlsx", 1),
      ],
    ),
    "Пакеты",
  )
  XLSX.utils.book_append_sheet(
    registry,
    worksheet([
      ...head("Поля пакетов"),
      ["ID пакета", "Поле (колонка) в выгрузке", "Что содержит", "Пример значения", "Обязательное", "Роль в связях", "Поле платформы (Исполнитель)"],
      ["ПРИМЕР", "Ссылка", "GUID", "", "Да", "Ключ записи", ""],
      ["P-011", "ИНН контрагента", "ИНН", "", "Да", "", "ИНН"],
    ]),
    "Поля пакетов",
  )
  const registryPath = join(dir, "Реестр-выгрузок.xlsx")
  writeFileSync(registryPath, XLSX.write(registry, { type: "buffer", bookType: "xlsx" }) as Buffer)
  return { dir, registryPath }
}

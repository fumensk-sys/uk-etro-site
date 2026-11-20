// Канонические поля по видам данных (docs/MIGRATION-FORMAT.md, разделы 2 и 4)
// и сопоставление колонок файла с ними.

export type DataKind =
  | "counterparties"
  | "contacts"
  | "buildings"
  | "premises"
  | "contracts"
  | "contractPremises"
  | "agreements"
  | "documents"

export const KIND_LABELS: Record<DataKind, string> = {
  counterparties: "Контрагенты",
  contacts: "Контактные лица",
  buildings: "Здания",
  premises: "Помещения",
  contracts: "Договоры",
  contractPremises: "Помещения по договорам",
  agreements: "Дополнительные соглашения",
  documents: "Документы (файлы)",
}

// Порядок загрузки: сначала то, на что ссылаются
export const KIND_ORDER: DataKind[] = [
  "counterparties",
  "contacts",
  "buildings",
  "premises",
  "contracts",
  "contractPremises",
  "agreements",
  "documents",
]

export type FieldDef = {
  key: string
  label: string
  // true — без поля запись не загружается; "column" — колонка должна быть в файле, но ячейка может быть пустой
  required?: boolean | "column"
  synonyms?: string[]
  // Колонки-коды ссылок из настройки списка 1С («Контрагент.Код»): важнее одноимённой колонки с наименованием
  preferred?: string[]
}

const DELETED: FieldDef = { key: "deleted", label: "ПометкаУдаления", synonyms: ["DeletionMark", "Удален", "Удалён"] }
const IS_GROUP: FieldDef = { key: "isGroup", label: "ЭтоГруппа", synonyms: ["IsFolder"] }
const PHONES: FieldDef = { key: "phones", label: "Телефоны", synonyms: ["Телефон", "Phone"] }
const EMAILS: FieldDef = { key: "emails", label: "Email", synonyms: ["Почта", "ЭлектроннаяПочта", "EMail", "Адрес электронной почты", "E-mail"] }
const EXTERNAL_ID: FieldDef = {
  key: "externalId",
  label: "Ссылка",
  synonyms: ["GUID", "УникальныйИдентификатор", "Ref_Key", "Ref", "ИдентификаторОбъекта", "Ссылка (GUID)"],
}
const CODE: FieldDef = { key: "code", label: "Код", synonyms: ["Code", "КодВ1С"] }

export const FIELDS: Record<DataKind, FieldDef[]> = {
  counterparties: [
    EXTERNAL_ID,
    CODE,
    { key: "name", label: "Наименование", required: true, synonyms: ["Description", "НаименованиеКраткое", "КраткоеНаименование"] },
    { key: "fullName", label: "НаименованиеПолное", synonyms: ["ПолноеНаименование", "FullName"] },
    { key: "kind", label: "Вид", synonyms: ["ЮридическоеФизическоеЛицо", "ЮрФизЛицо", "ВидКонтрагента", "ЮрФизЛицо"] },
    { key: "inn", label: "ИНН", synonyms: ["INN"] },
    { key: "kpp", label: "КПП", synonyms: ["KPP"] },
    { key: "ogrn", label: "ОГРН", synonyms: ["ОГРНИП", "РегистрационныйНомер", "OGRN"] },
    { key: "legalAddress", label: "ЮрАдрес", synonyms: ["ЮридическийАдрес", "АдресЮридический"] },
    { key: "postalAddress", label: "ПочтовыйАдрес", synonyms: ["ФактическийАдрес", "АдресПочтовый"] },
    PHONES,
    EMAILS,
    DELETED,
    IS_GROUP,
    { key: "comment", label: "Комментарий", synonyms: ["Comment"] },
  ],
  contacts: [
    EXTERNAL_ID,
    CODE,
    {
      key: "counterpartyRef",
      label: "Контрагент",
      required: true,
      synonyms: ["Владелец", "ОбъектВладелец", "Контрагент_Key", "Owner_Key", "ОбъектВладелец_Key"],
      preferred: ["Контрагент.Код", "Владелец.Код", "ОбъектВладелец.Код", "КодКонтрагента", "Контрагент.Ссылка", "Владелец.Ссылка"],
    },
    { key: "fullName", label: "ФИО", synonyms: ["Наименование", "Description", "Представление"] },
    { key: "lastName", label: "Фамилия" },
    { key: "firstName", label: "Имя" },
    { key: "middleName", label: "Отчество" },
    { key: "position", label: "Должность", synonyms: ["ДолжностьПоВизитке"] },
    PHONES,
    EMAILS,
    DELETED,
  ],
  buildings: [
    EXTERNAL_ID,
    CODE,
    { key: "name", label: "Наименование", required: true, synonyms: ["Description", "Здание"] },
    { key: "address", label: "Адрес", required: "column", synonyms: ["АдресЗдания", "Address"] },
    { key: "totalArea", label: "ОбщаяПлощадь", synonyms: ["Площадь", "ПлощадьОбщая"] },
    { key: "floors", label: "Этажность", synonyms: ["КоличествоЭтажей", "Этажей"] },
    DELETED,
    IS_GROUP,
  ],
  premises: [
    EXTERNAL_ID,
    CODE,
    {
      key: "buildingRef",
      label: "Здание",
      required: true,
      synonyms: ["Объект", "Здание_Key", "Корпус", "ОбъектНедвижимости"],
      preferred: ["Здание.Код", "Объект.Код", "Владелец.Код", "КодЗдания", "Здание.Ссылка"],
    },
    { key: "number", label: "Номер", required: true, synonyms: ["НомерПомещения"] },
    { key: "floor", label: "Этаж", required: true },
    { key: "area", label: "Площадь", required: true, synonyms: ["ПлощадьПомещения", "Площадь, м2", "Площадь м2"] },
    { key: "title", label: "Наименование", synonyms: ["Description"] },
    { key: "purpose", label: "Назначение", synonyms: ["ВидПомещения", "ТипПомещения"] },
    { key: "occupied", label: "Занято", synonyms: ["Занятость", "Сдано"] },
    { key: "vacateDate", label: "ДатаОсвобождения", synonyms: ["ПлановаяДатаОсвобождения"] },
    { key: "monthlyRate", label: "СтавкаВМесяц", synonyms: ["Ставка", "АренднаяПлата"] },
    DELETED,
    IS_GROUP,
  ],
  contracts: [
    EXTERNAL_ID,
    CODE,
    { key: "number", label: "Номер", required: true, synonyms: ["НомерДоговора"] },
    { key: "date", label: "Дата", required: true, synonyms: ["ДатаДоговора"] },
    { key: "organization", label: "Организация", required: "column", synonyms: ["Арендодатель", "Организация_Key"], preferred: ["Организация.ИНН"] },
    {
      key: "counterpartyRef",
      label: "Контрагент",
      required: true,
      synonyms: ["Владелец", "Арендатор", "Контрагент_Key", "Owner_Key"],
      preferred: ["Контрагент.Код", "Владелец.Код", "КодКонтрагента", "Контрагент.Ссылка", "Владелец.Ссылка"],
    },
    { key: "contractKind", label: "ВидДоговора", required: "column", synonyms: ["Вид"] },
    {
      key: "premisesRefs",
      label: "Помещения",
      synonyms: ["Помещение", "ОбъектыАренды", "ОбъектАренды"],
      preferred: ["Помещения.Код", "Помещение.Код", "КодыПомещений", "ОбъектАренды.Код"],
    },
    { key: "startDate", label: "ДатаНачала", synonyms: ["НачалоДействия", "ДатаНачалаДействия"] },
    { key: "endDate", label: "ДатаОкончания", synonyms: ["СрокДействия", "ОкончаниеДействия", "ДатаОкончанияДействия"] },
    { key: "terminationDate", label: "ДатаРасторжения", synonyms: ["ДатаПрекращения"] },
    { key: "status", label: "Статус", synonyms: ["СостояниеДоговора", "Состояние"] },
    { key: "monthlyAmount", label: "СуммаВМесяц", synonyms: ["Сумма", "АренднаяПлата", "СуммаДоговора"] },
    { key: "currency", label: "Валюта", synonyms: ["ВалютаВзаиморасчетов"] },
    { key: "title", label: "Наименование", synonyms: ["Description"] },
    DELETED,
    IS_GROUP,
  ],
  contractPremises: [
    {
      key: "contractRef",
      label: "Договор",
      required: true,
      synonyms: ["ДоговорКонтрагента", "Договор_Key", "Ref_Key"],
      preferred: ["Договор.Код", "КодДоговора", "Договор.Ссылка"],
    },
    {
      key: "premiseRef",
      label: "Помещение",
      required: true,
      synonyms: ["ОбъектАренды", "Помещение_Key"],
      preferred: ["Помещение.Код", "КодПомещения", "ОбъектАренды.Код"],
    },
    { key: "area", label: "Площадь" },
    { key: "monthlyRate", label: "СтавкаВМесяц", synonyms: ["Ставка", "АренднаяПлата"] },
    { key: "startDate", label: "ДатаНачала" },
    { key: "endDate", label: "ДатаОкончания" },
  ],
  agreements: [
    EXTERNAL_ID,
    {
      key: "contractRef",
      label: "Договор",
      required: true,
      synonyms: ["ДоговорКонтрагента", "Договор_Key", "Владелец"],
      preferred: ["Договор.Код", "КодДоговора", "Договор.Ссылка", "Владелец.Код"],
    },
    { key: "number", label: "Номер", required: true },
    { key: "date", label: "Дата", required: true },
    { key: "summary", label: "Содержание", synonyms: ["Комментарий", "Предмет"] },
    { key: "startDate", label: "ДатаНачала", synonyms: ["ДатаВступленияВСилу"] },
    { key: "newEndDate", label: "НоваяДатаОкончания" },
    { key: "newMonthlyAmount", label: "НоваяСуммаВМесяц" },
    DELETED,
  ],
  documents: [
    { key: "fileName", label: "ИмяФайла", required: true, synonyms: ["Файл", "ПутьКФайлу"] },
    { key: "docKind", label: "ВидДокумента", required: true, synonyms: ["Вид"] },
    { key: "number", label: "Номер" },
    { key: "date", label: "Дата" },
    { key: "contractRef", label: "Договор", synonyms: ["ДоговорКонтрагента", "Договор_Key"], preferred: ["Договор.Код", "КодДоговора"] },
    { key: "agreementRef", label: "ДопСоглашение", synonyms: ["ДополнительноеСоглашение"], preferred: ["ДопСоглашение.Код"] },
    { key: "counterpartyRef", label: "Контрагент", synonyms: ["Контрагент_Key"], preferred: ["Контрагент.Код", "КодКонтрагента"] },
    { key: "comment", label: "Комментарий" },
  ],
}

export function headerKey(header: string): string {
  return header
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[\s._\-()/\\№"«»]/g, "")
}

export type ColumnMap = {
  // ключ поля → индекс колонки
  fields: Map<string, number>
  // колонки файла, которые не узнаны
  unknown: string[]
  // обязательные поля, для которых нет колонки
  missing: FieldDef[]
}

// overrides: имя колонки в файле → метка канонического поля (лист «Поля пакетов», колонки B и G)
export function mapColumns(kind: DataKind, headers: string[], overrides: Map<string, string> = new Map()): ColumnMap {
  const defs = FIELDS[kind]
  const byLabel = new Map<string, FieldDef>()
  for (const def of defs) {
    byLabel.set(headerKey(def.label), def)
    byLabel.set(headerKey(def.key), def)
  }
  const bySynonym = new Map<string, FieldDef>()
  for (const def of defs) {
    for (const synonym of def.synonyms ?? []) {
      const key = headerKey(synonym)
      if (!bySynonym.has(key)) bySynonym.set(key, def)
    }
  }
  const overrideByHeader = new Map<string, string>()
  for (const [column, label] of overrides) overrideByHeader.set(headerKey(column), headerKey(label))

  const fields = new Map<string, number>()
  const used = new Set<number>()
  const take = (def: FieldDef | undefined, index: number) => {
    if (!def || fields.has(def.key) || used.has(index)) return
    fields.set(def.key, index)
    used.add(index)
  }
  const keys = headers.map((header) => headerKey(header))
  // 1. Явные соответствия с листа «Поля пакетов»
  keys.forEach((key, index) => {
    const label = overrideByHeader.get(key)
    if (label) take(byLabel.get(label), index)
  })
  // 2. Колонки-коды ссылок («Контрагент.Код») важнее колонки с представлением («Контрагент»)
  for (const def of defs) {
    for (const name of def.preferred ?? []) {
      const index = keys.indexOf(headerKey(name))
      if (index >= 0) take(def, index)
    }
  }
  // 3. Точные имена, 4. синонимы
  keys.forEach((key, index) => {
    if (key) take(byLabel.get(key), index)
  })
  keys.forEach((key, index) => {
    if (key) take(bySynonym.get(key), index)
  })
  const unknown = headers.filter((_, index) => keys[index] && !used.has(index))
  const missing = defs.filter((def) => def.required && !fields.has(def.key))
  return { fields, unknown, missing }
}

// Служебные реквизиты 1С и OData, которые загрузчик не переносит, но которые часто есть в выгрузке
const SERVICE_HEADERS = [
  "Родитель",
  "Parent_Key",
  "Предопределенный",
  "Predefined",
  "ИмяПредопределенныхДанных",
  "PredefinedDataName",
  "ВерсияДанных",
  "DataVersion",
  "Ответственный",
  "Подразделение",
  "ДатаСоздания",
  "Описание",
  "Description",
  "Owner_Key",
  "Представление",
]

let knownHeaders: Set<string> | null = null

// Имя колонки известно загрузчику (поле любого вида данных или служебный реквизит).
// Такие имена можно показывать в сводке без ПДн.
export function isKnownHeader(header: string): boolean {
  if (!knownHeaders) {
    knownHeaders = new Set(SERVICE_HEADERS.map(headerKey))
    for (const defs of Object.values(FIELDS)) {
      for (const def of defs) {
        for (const name of [def.label, def.key, ...(def.synonyms ?? []), ...(def.preferred ?? [])]) knownHeaders.add(headerKey(name))
      }
    }
  }
  const key = headerKey(header)
  return key !== "" && knownHeaders.has(key)
}

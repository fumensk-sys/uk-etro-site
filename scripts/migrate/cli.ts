// Загрузчик данных из 1С (ТЗ № 2, п. 3.8). Порядок работы — docs/MIGRATION-TRIAL.md.
//
//   node node_modules/tsx/dist/cli.mjs scripts/migrate/cli.ts check --registry <реестр.xlsx> [--dir <каталог выгрузок>]
//        [--out <папка отчёта>] [--snapshot ГГГГ-ММ-ДД] [--rental-kinds "Аренда;СПокупателем"]
//        [--source-code S7=1c:new] [--decisions <Отчёт-сверки.xlsx>]
//   node node_modules/tsx/dist/cli.mjs scripts/migrate/cli.ts control-data <папка> [--force]
// То же через npm: npm run migrate1c:check -- …, npm run migrate1c:control-data -- <папка>.
//
// check ничего не пишет в базу данных и никуда не отправляет данные: только читает файлы и
// сохраняет отчёт в папку вне репозитория.
import { CheckError, runCheck } from "./lib/check"
import { writeControlData } from "./lib/control-data"
import { ImportError, runImport } from "./lib/import-db"
import { importPhotobank } from "./lib/photobank"

const RUN = "node node_modules/tsx/dist/cli.mjs scripts/migrate/cli.ts"

const USAGE = `Использование: ${RUN} <команда> [ключи]
  check         проверка выгрузок без базы данных, отчёт сверки
    --registry <файл>      реестр выгрузок (XLSX по форме Реестр-выгрузок-v1)
    --dir <папка>          каталог выгрузок (по умолчанию папка реестра)
    --out <папка>          куда сохранить отчёт (по умолчанию <каталог>/_reports/check-<дата>)
    --snapshot <дата>      дата среза ГГГГ-ММ-ДД (по умолчанию самая поздняя из реестра)
    --allow-incomplete-premises  помещения без площади/этажа/здания грузить скрытыми черновиками (площадь берётся из ставок, если они в реестре)
    --rental-kinds <список> значения «ВидДоговора», которые считаются арендой, через ;
    --source-code S7=1c:x  код источника для нового ID (можно несколько раз)
    --decisions <файл>     прошлый Отчёт-сверки.xlsx с заполненной колонкой «Решение»
  control-data <папка>     записать вымышленные контрольные выгрузки двух баз и реестр
    --force                в непустую папку (файлы контрольных данных перезаписываются)
  import        проверка и загрузка в PostgreSQL из DATABASE_URL (повторный запуск дублей не создаёт)
    --confirm <база>       имя базы из DATABASE_URL (обязательно)
    --mode trial|final     пробная (по умолчанию) или итоговая загрузка
    --with-files           переносить сканы документов (пакеты «Документы»)
    --links <файл.json>    связи с объектами сайта: {"buildings": {"<источник>|<ключ>": "<id>"}, "premises": {…}}
    --registry, --dir, --out, --snapshot, --rental-kinds, --decisions — как у check
  photos <папка>  дозагрузка фотобанка: опись «ИмяФайла;Помещение;Порядок» (GUID 1С или id помещения)
    --confirm <база>       имя базы из DATABASE_URL (обязательно)`

type Parsed = { command: string; positional: string[]; options: Map<string, string[]> }

// Ключи без значения
const FLAGS = new Set(["force", "help", "with-files", "allow-incomplete-premises"])

function parse(argv: string[]): Parsed {
  const [first = "", ...others] = argv
  // «--help» первым аргументом — не команда
  const [command, rest] = first.startsWith("-") ? ["", argv] : [first, others]
  const positional: string[] = []
  const options = new Map<string, string[]>()
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index]
    if (arg === "--help" || arg === "-h") {
      options.set("help", ["1"])
      continue
    }
    if (arg.startsWith("--")) {
      const body = arg.slice(2)
      const equals = body.indexOf("=")
      const name = equals >= 0 ? body.slice(0, equals) : body
      if (FLAGS.has(name) && equals < 0) {
        options.set(name, ["1"])
        continue
      }
      const value = equals >= 0 ? body.slice(equals + 1) : rest[index + 1]
      if (equals < 0) index += 1
      if (value === undefined) throw new CheckError(`Для --${name} не указано значение`)
      options.set(name, [...(options.get(name) ?? []), value])
    } else {
      positional.push(arg)
    }
  }
  return { command, positional, options }
}

async function main(argv: string[]): Promise<number> {
  let parsed: Parsed
  try {
    parsed = parse(argv)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 2
  }
  const one = (name: string) => parsed.options.get(name)?.at(-1)
  if (!parsed.command || parsed.options.has("help")) {
    console.log(USAGE)
    return parsed.command || parsed.options.has("help") ? 0 : 2
  }
  try {
    if (parsed.command === "control-data") {
      const dir = parsed.positional[0] ?? one("dir")
      if (!dir) throw new CheckError("Укажите папку для контрольных данных")
      const result = writeControlData(dir, { force: parsed.options.has("force") })
      console.log(`Контрольные выгрузки записаны: ${result.dir}`)
      console.log(`Проверка: ${RUN} check --registry "${result.registryPath}"`)
      return 0
    }
    if (parsed.command === "check") {
      const sourceCodes: Record<string, string> = {}
      for (const pair of parsed.options.get("source-code") ?? []) {
        const match = /^(S\d+)=(.+)$/i.exec(pair.trim())
        if (!match) throw new CheckError(`--source-code ожидает вид S7=1c:new, получено «${pair}»`)
        sourceCodes[match[1].toUpperCase()] = match[2].trim()
      }
      const rental = one("rental-kinds")
      const result = runCheck({
        registry: one("registry"),
        dir: one("dir"),
        out: one("out"),
        snapshotDate: one("snapshot"),
        rentalKinds: rental ? rental.split(/[;,]/).map((item) => item.trim()).filter(Boolean) : undefined,
        sourceCodes,
        decisions: one("decisions"),
        allowIncompletePremises: parsed.options.has("allow-incomplete-premises"),
      })
      const { summary } = result
      // В консоль — только числа: её вывод могут переслать в чат
      console.log(`Пакетов: ${summary.packages.length}, прочитано: ${summary.packages.filter((item) => item.status === "ok").length}`)
      for (const row of summary.entities) console.log(`${row.label}: записей ${row.records}, на платформе ${row.entities}, в двух базах ${row.inTwoSources}`)
      console.log(`Договоров аренды: ${summary.contracts.rental}, загрузятся: ${summary.contracts.loadable}; арендаторов: ${summary.tenants}`)
      console.log(`Неоднозначных групп (решает Заказчик): ${result.match.conflicts.length}, неподтверждённых связей: ${result.match.links.length}`)
      console.log(`Ошибок в строках: ${summary.errors}, предупреждений: ${summary.warnings}`)
      for (const warning of result.warnings) console.log(`Внимание: ${warning}`)
      console.log("")
      console.log(`Полный отчёт (с персональными данными, не пересылать): ${result.files.fullXlsx}`)
      console.log(`Сводка без персональных данных (можно передать в чат): ${result.files.summaryMarkdown}`)
      console.log(`Манифест: ${result.files.manifest}`)
      return 0
    }
    if (parsed.command === "import") {
      const confirm = one("confirm")
      if (!confirm) throw new CheckError("Укажите --confirm <имя базы из DATABASE_URL>: защита от записи не в ту базу")
      const mode = one("mode") ?? "trial"
      if (mode !== "trial" && mode !== "final") throw new CheckError("--mode: trial или final")
      const rental = one("rental-kinds")
      const { summary, reportPath } = await runImport({
        registry: one("registry"),
        dir: one("dir"),
        out: one("out"),
        snapshotDate: one("snapshot"),
        rentalKinds: rental ? rental.split(/[;,]/).map((item) => item.trim()).filter(Boolean) : undefined,
        decisions: one("decisions"),
        allowIncompletePremises: parsed.options.has("allow-incomplete-premises"),
        links: one("links"),
        confirm,
        mode,
        withFiles: parsed.options.has("with-files"),
        actorLabel: one("actor") ?? "",
      })
      // В консоль — только числа (как у check).
      for (const [kind, k] of Object.entries(summary.counters)) {
        console.log(`${kind}: прочитано ${k.read}, создано ${k.created}, обновлено ${k.updated}, без изменений ${k.unchanged}, пропущено ${k.skipped}, ошибок ${k.errors}`)
      }
      console.log(`На решение Заказчика: ${summary.pendingDecisions.length}; замечаний: ${summary.problems.length}; запуск ${summary.runId}`)
      console.log(`Отчёт загрузки: ${reportPath}`)
      return 0
    }
    if (parsed.command === "photos") {
      const dir = parsed.positional[0] ?? one("dir")
      const confirm = one("confirm")
      if (!dir || !confirm) throw new CheckError("Укажите папку фотобанка и --confirm <имя базы>")
      const result = await importPhotobank({ dir, confirm })
      console.log(`Фото: прочитано ${result.read}, добавлено ${result.created}, уже были ${result.unchanged}, не сопоставлено ${result.unmatched.length}, ошибок ${result.errors.length}`)
      console.log(`Отчёт: ${result.reportPath}`)
      return 0
    }
    console.error(`Неизвестная команда «${parsed.command}»\n\n${USAGE}`)
    return 2
  } catch (error) {
    if (error instanceof ImportError) {
      console.error(error.message)
      return 2
    }
    if (error instanceof CheckError) {
      console.error(error.message)
      return 2
    }
    // Текст непредвиденной ошибки может цитировать файл выгрузки: по умолчанию не печатается
    if (process.env.MIGRATE_DEBUG === "1") throw error
    console.error(
      `Непредвиденная ошибка загрузчика (${error instanceof Error ? error.name : typeof error}). Повторите с переменной MIGRATE_DEBUG=1, чтобы увидеть подробности; такой вывод может содержать данные из файлов, в чат его не пересылайте.`,
    )
    return 1
  }
}

void main(process.argv.slice(2)).then((code) => {
  process.exitCode = code
})

/**
 * Справочник подразделений УК «ЭТРО» (Этап 2, «Структура.docx»): номер, название, вид для маршрутизации.
 * ФИО сотрудников в репозиторий не попадают: они читаются из файла Заказчика при запуске
 * scripts/seed-stage2-reference.ts (--staff <путь>) и только связываются с существующими учётными записями.
 */
import type { DepartmentKind } from "@prisma/client"

export type DepartmentSeed = { code: string; name: string; kind: DepartmentKind }

// Вид определяет маршрутизацию обращений (RoutingRule); спорные — в открытых вопросах протокола настройки.
export const DEPARTMENT_SEEDS: readonly DepartmentSeed[] = [
  { code: "98", name: "98 отдел администрации", kind: "MANAGEMENT" },
  { code: "72", name: "72 отдел капитального строительства", kind: "MAINTENANCE" },
  { code: "35", name: "35 отдел главного инженера (ЭМК)", kind: "MAINTENANCE" },
  { code: "39", name: "39 административно-хозяйственный отдел", kind: "CLEANING" },
  { code: "33", name: "33 отдел эксплуатации систем СКУД, АПС, видеонаблюдения, парковок и оборудования", kind: "SECURITY" },
  { code: "51", name: "51 отдел аренды", kind: "CONTRACTS" },
  { code: "74", name: "74 отдел экономической безопасности", kind: "SECURITY" },
]

export type StaffEntry = {
  departmentCode: string
  lastName: string
  firstName: string
  middleName: string
  position: string
  role: "HEAD" | "DEPUTY" | "MEMBER"
}

const HEADER = /^(?:([0-9]{2})\s+отдел|ЭМК\s*-\s*([0-9]{2}))/i
// «Фамилия Имя Отчество – должность» с любым тире (-, –, —) и пробелами вокруг.
const PERSON = /^([А-ЯЁ][а-яё-]+)\s+([А-ЯЁ][а-яё-]+)\s+([А-ЯЁ][а-яё-]+)\s*[-–—]\s*(.+)$/

function staffRole(departmentCode: string, position: string): StaffEntry["role"] {
  const text = position.toLowerCase()
  // Начальник службы внутри отдела — руководитель подразделения нижнего уровня, а не отдела.
  if (/^заместитель начальника службы/.test(text) || /^начальник службы/.test(text)) return "MEMBER"
  if (/^заместитель начальника/.test(text)) return "DEPUTY"
  if (/^начальник/.test(text)) return "HEAD"
  if (departmentCode === "98" && /^генеральный директор/.test(text)) return "HEAD"
  if (departmentCode === "35" && /^главный инженер/.test(text)) return "HEAD"
  return "MEMBER"
}

/**
 * Разбор текста «Структуры»: заголовки «NN отдел …» / «ЭМК -NN», затем строки сотрудников.
 * Главный инженер 35 отдела указан в блоке 98 — относится к отделу из текста должности, если там «NN отдела».
 */
export function parseStaffStructure(text: string): { entries: StaffEntry[]; skipped: string[] } {
  const entries: StaffEntry[] = []
  const skipped: string[] = []
  let current: string | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, " ").trim()
    if (!line) continue
    const header = HEADER.exec(line)
    if (header) {
      current = header[1] ?? header[2]
      continue
    }
    const person = PERSON.exec(line)
    if (!person || !current) {
      skipped.push(line)
      continue
    }
    const position = person[4].trim()
    const own = /(?:^|\s)([0-9]{2})\s+(?:отдела|службы)(?=\s|$|[,.])/.exec(position)?.[1]
    const departmentCode = own && DEPARTMENT_SEEDS.some((seed) => seed.code === own) ? own : current
    entries.push({
      departmentCode,
      lastName: person[1],
      firstName: person[2],
      middleName: person[3],
      position,
      role: staffRole(departmentCode, position),
    })
  }
  return { entries, skipped }
}

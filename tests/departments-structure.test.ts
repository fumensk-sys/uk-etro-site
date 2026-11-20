import assert from "node:assert/strict"
import test from "node:test"
import { DEPARTMENT_SEEDS, parseStaffStructure } from "../lib/departments/structure"

// Вымышленные ФИО: настоящая структура Заказчика в репозиторий не попадает.
const SAMPLE = [
  "98 отдел  Администрации",
  "Иванов  Иван Иванович - Генеральный директор",
  "Петров Пётр Петрович – Главный инженер 35 отдела главного инженера",
  "ЭМК -35",
  "Сидоров Сидор Сидорович –Начальник службы обслуживания 35 отдела главного инженера",
  "Кузнецова Анна Павловна – ведущий инженер",
  "51 отдел аренды",
  "Смирнова Ольга Ивановна – Заместитель начальника 51 отдела аренды",
  "",
  "Пояснение без формата",
].join("\r\n")

test("staff structure: departments, roles and cross-department heads", () => {
  const { entries, skipped } = parseStaffStructure(SAMPLE)
  assert.deepEqual(
    entries.map((entry) => [entry.departmentCode, entry.lastName, entry.role]),
    [
      ["98", "Иванов", "HEAD"],
      ["35", "Петров", "HEAD"],
      ["35", "Сидоров", "MEMBER"],
      ["35", "Кузнецова", "MEMBER"],
      ["51", "Смирнова", "DEPUTY"],
    ],
  )
  assert.deepEqual(skipped, ["Пояснение без формата"])
})

test("department seeds: seven departments with unique codes and names", () => {
  assert.deepEqual(DEPARTMENT_SEEDS.map((seed) => seed.code), ["98", "72", "35", "39", "33", "51", "74"])
  assert.equal(new Set(DEPARTMENT_SEEDS.map((seed) => seed.name)).size, 7)
  for (const seed of DEPARTMENT_SEEDS) assert.ok(seed.name.startsWith(`${seed.code} `))
})

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { reportCategoryValues, parseReportFilters } from "../lib/admin-reporting"
import { WORK_TYPE_CATEGORIES } from "../lib/employee/work-types-route"
import { adminRequestFilterCategories, getRequestCategoryLabel, plannedTaskCategories } from "../lib/labels"
import { MAIL_REQUEST_CATEGORIES, MAIL_REQUEST_CATEGORY_IDS } from "../lib/mail/request-from-mail-helpers"
import { requestCategories } from "../lib/request-categories"
import { listFilterDepartments } from "../lib/requests/assignees"
import {
  UNASSIGNED_ASSIGNEE_FILTER,
  buildAssigneeFilterOptions,
  buildCategoryFilterOptions,
  buildDepartmentFilterOptions,
  filterAdminRequests,
  type FilterableBoardRequest,
} from "../lib/requests/board-filters"
import { categoriesForKinds, departmentKindForCategory } from "../lib/requests/department-routing"

const sampleRequests: FilterableBoardRequest[] = [
  {
    id: "req-1",
    number: 1001,
    subject: "Ремонт перегородки в коридоре",
    description: "Требуется заделать трещину и покрасить стену",
    category: "construction",
    priority: "high",
    status: "new",
    authorId: "t-1",
    authorName: "ООО «Альфа»",
    assignedToId: null,
    assignedToName: null,
    departmentId: "dep-maint",
    departmentName: "Эксплуатация",
  },
  {
    id: "req-2",
    number: 1002,
    subject: "Замена автомата в щитке",
    description: "Выбивает линию освещения",
    category: "ELECTRICAL",
    priority: "medium",
    status: "in_progress",
    authorId: "t-2",
    authorName: "ООО «Бета»",
    assignedToId: "emp-1",
    assignedToName: "Иван Мастер",
    departmentId: "dep-maint",
    departmentName: "Эксплуатация",
  },
  {
    id: "req-3",
    number: 1003,
    subject: "Генеральная уборка холла",
    description: "Убрать после заезда арендатора",
    category: "CLEANING",
    priority: "low",
    status: "done",
    authorId: "t-1",
    authorName: "ООО «Альфа»",
    assignedToId: "emp-2",
    assignedToName: "Ольга Клининг",
    departmentId: "dep-clean",
    departmentName: "Клининг",
  },
]

test("фильтры доски заявок отбирают по подразделению, исполнителю, «Не назначен» и категории без учёта регистра", () => {
  const base = {
    searchQuery: "",
    priorityFilter: "all",
    categoryFilter: "all",
    statusFilter: "all",
    tenantFilter: "all",
    departmentFilter: "all",
    assigneeFilter: "all",
  }

  assert.deepEqual(
    filterAdminRequests(sampleRequests, { ...base, departmentFilter: "dep-maint" }).map((r) => r.id),
    ["req-1", "req-2"],
  )

  assert.deepEqual(
    filterAdminRequests(sampleRequests, { ...base, assigneeFilter: UNASSIGNED_ASSIGNEE_FILTER }).map((r) => r.id),
    ["req-1"],
  )

  assert.deepEqual(
    filterAdminRequests(sampleRequests, { ...base, departmentFilter: "dep-maint", assigneeFilter: "emp-1" }).map((r) => r.id),
    ["req-2"],
  )

  assert.deepEqual(
    filterAdminRequests(sampleRequests, { ...base, categoryFilter: "CONSTRUCTION" }).map((r) => r.id),
    ["req-1"],
  )
})

test("списки опций фильтров подразделений и исполнителей объединяют справочник и видимые заявки, сужаясь по выбранному подразделению", () => {
  const departments = buildDepartmentFilterOptions(sampleRequests, [
    { id: "dep-maint", name: "Эксплуатация" },
    { id: "dep-sec", name: "Охрана" },
  ])
  assert.deepEqual(
    departments.map((item) => item.id),
    ["dep-clean", "dep-sec", "dep-maint"],
  )

  const employees = [
    { id: "emp-1", name: "Иван Мастер", departmentId: "dep-maint" },
    { id: "emp-3", name: "Сергей Электрик", departmentId: "dep-maint" },
    { id: "emp-2", name: "Ольга Клининг", departmentId: "dep-clean" },
  ]
  const maintAssignees = buildAssigneeFilterOptions(sampleRequests, employees, "dep-maint")
  assert.deepEqual(
    maintAssignees.map((item) => item.id),
    ["emp-1", "emp-3"],
  )
  const allAssignees = buildAssigneeFilterOptions(sampleRequests, employees, "all")
  assert.deepEqual(
    allAssignees.map((item) => item.id),
    ["emp-1", "emp-2", "emp-3"],
  )

  const categories = buildCategoryFilterOptions(sampleRequests, adminRequestFilterCategories)
  assert.equal(categories.includes("CONSTRUCTION"), true)
  assert.equal(categories.filter((c) => c === "CONSTRUCTION").length, 1, "регистр нормализован без дублей")
})

test("listFilterDepartments отдаёт ADMIN все активные подразделения, а DEPT_HEAD — только его область видимости", async () => {
  const seenWhere: object[] = []
  const fakeDb = {
    department: {
      async findMany(args: { where: object }) {
        seenWhere.push(args.where)
        return [{ id: "dep-1", name: "Эксплуатация" }]
      },
    },
    user: {
      async findMany() {
        return []
      },
    },
  }

  const adminRows = await listFilterDepartments({ id: "a1", role: "ADMIN", departmentId: null }, [], fakeDb)
  assert.equal(adminRows.length, 1)
  assert.deepEqual(seenWhere[0], { isActive: true })

  const headRows = await listFilterDepartments({ id: "h1", role: "DEPT_HEAD", departmentId: "dep-1" }, ["dep-1"], fakeDb)
  assert.equal(headRows.length, 1)
  assert.deepEqual(seenWhere[1], { isActive: true, id: { in: ["dep-1"] } })

  const emptyHead = await listFilterDepartments({ id: "h2", role: "DEPT_HEAD", departmentId: null }, [], fakeDb)
  assert.deepEqual(emptyHead, [])

  const officer = await listFilterDepartments({ id: "c1", role: "CONTRACT_OFFICER", departmentId: "dep-c" }, ["dep-c"], fakeDb)
  assert.deepEqual(officer, [])
})

test("категория «Строительные работы» (CONSTRUCTION) подключена во всех справочниках, формах, маршрутизации и отчётах", () => {
  assert.equal(getRequestCategoryLabel("CONSTRUCTION"), "Строительные работы")
  assert.equal(getRequestCategoryLabel("construction"), "Строительные работы")
  assert.equal((plannedTaskCategories as readonly string[]).includes("CONSTRUCTION"), true)
  assert.equal((adminRequestFilterCategories as readonly string[]).includes("CONSTRUCTION"), true)
  assert.equal((requestCategories as readonly string[]).includes("CONSTRUCTION"), true)
  assert.equal((WORK_TYPE_CATEGORIES as readonly string[]).includes("CONSTRUCTION"), true)
  assert.equal((reportCategoryValues as readonly string[]).includes("CONSTRUCTION"), true)
  assert.equal((MAIL_REQUEST_CATEGORY_IDS as readonly string[]).includes("CONSTRUCTION"), true)
  assert.equal(
    MAIL_REQUEST_CATEGORIES.some((item) => item.id === "CONSTRUCTION" && item.label === "Строительные работы"),
    true,
  )
  assert.equal(departmentKindForCategory("CONSTRUCTION"), "MAINTENANCE")
  assert.equal(categoriesForKinds(["MAINTENANCE"]).includes("CONSTRUCTION"), true)

  const parsedReport = parseReportFilters(new URLSearchParams({ category: "CONSTRUCTION" }))
  assert.equal(parsedReport.category, "CONSTRUCTION")

  const migrationSql = readFileSync(
    join(process.cwd(), "prisma/migrations/20261224120000_work_type_construction/migration.sql"),
    "utf8",
  )
  assert.match(migrationSql, /'Строительные работы'/)
  assert.match(migrationSql, /'CONSTRUCTION'/)
  assert.match(migrationSql, /ON CONFLICT DO NOTHING/)
})

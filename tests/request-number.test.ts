import assert from "node:assert/strict"
import test from "node:test"
import {
  formatRequestNumber,
  formatRequestNumberValue,
  matchesRequestSearch,
  parseRequestLookup,
  parseRequestNumber,
} from "../lib/requests/number"
import { requestListWhere, type RequestListFilters } from "../lib/requests/request-list-query"
import { requestIdMatch } from "../lib/paid-works/production"
import { toReportExportRows, type ReportRow } from "../lib/admin-reporting"
import { EVENT_DEFINITIONS } from "../lib/notifications/events"
import { buildTemplateVariables } from "../lib/notifications/service"
import { renderTemplate, TITLE_MAX_LENGTH } from "../lib/notifications/templates"
import { requestNumber } from "../components/tenant/request-number"
import { taskNumber } from "../lib/employee/tasks"

const emptyFilters: RequestListFilters = {
  q: "",
  statuses: [],
  priority: null,
  category: null,
  premiseId: null,
  authorId: null,
  assignedToId: null,
}

test("formatRequestNumber и обёртки форматируют порядковый номер и держат CUID-резерв", () => {
  assert.equal(formatRequestNumber(1024), "№ 1024")
  assert.equal(formatRequestNumberValue(1024), "1024")
  assert.equal(formatRequestNumber({ number: 1001, id: "cm0xyz1234567890abcdefFG536F" }), "№ 1001")
  assert.equal(formatRequestNumber(null, "cm0xyz1234567890abcdefFG536F"), "№ FG536F")
  assert.equal(formatRequestNumber("cm0xyz1234567890abcdefFG536F"), "№ FG536F")
  assert.equal(requestNumber(1024, "cm0xyzFG536F"), "1024")
  assert.equal(requestNumber(null, "cm0xyzFG536F"), "FG536F")
  assert.equal(taskNumber(1024, "cm0xyzFG536F"), "1024")
  assert.equal(taskNumber("cm0xyzFG536F"), "FG536F")
})

test("parseRequestNumber и parseRequestLookup понимают 1024, № 1024, #1024, короткий код и CUID", () => {
  assert.equal(parseRequestNumber("1024"), 1024)
  assert.equal(parseRequestNumber("№ 1024"), 1024)
  assert.equal(parseRequestNumber("№1024"), 1024)
  assert.equal(parseRequestNumber("#1024"), 1024)
  assert.equal(parseRequestNumber("# 1024"), 1024)
  assert.equal(parseRequestNumber("0"), null)
  assert.equal(parseRequestNumber("-5"), null)
  assert.equal(parseRequestNumber("9999999999"), null)
  assert.equal(parseRequestNumber("FG536F"), null)

  assert.deepEqual(parseRequestLookup("№ 1024"), { raw: "№ 1024", number: 1024, shortCode: null })
  assert.deepEqual(parseRequestLookup("FG536F"), { raw: "FG536F", number: null, shortCode: "FG536F" })
  assert.deepEqual(parseRequestLookup("#fg536f"), { raw: "#fg536f", number: null, shortCode: "FG536F" })
  assert.deepEqual(parseRequestLookup("123456"), { raw: "123456", number: 123456, shortCode: "123456" })
})

test("requestListWhere ищет по «1024», «№ 1024», «#1024» и 6-значному коду без потери токена", () => {
  const bySign = requestListWhere({ ...emptyFilters, q: "№ 1024" })
  assert.ok(Array.isArray(bySign.AND) && bySign.AND.length === 1, "«№ 1024» склеивается в один поисковый токен")
  const or = bySign.AND[0]?.OR
  assert.ok(Array.isArray(or) && or.some((cond) => cond.number === 1024))

  const byHash = requestListWhere({ ...emptyFilters, q: "#1024 протечка" })
  assert.ok(Array.isArray(byHash.AND) && byHash.AND.length === 2)
  assert.ok(byHash.AND[0]?.OR?.some((cond) => cond.number === 1024))

  const byShort = requestListWhere({ ...emptyFilters, q: "fg536f" })
  assert.ok(Array.isArray(byShort.AND) && byShort.AND[0]?.OR?.some((cond) => {
    const idFilter = cond.id as { endsWith?: string } | string | undefined
    return typeof idFilter === "object" && idFilter?.endsWith === "FG536F"
  }))
})

test("requestIdMatch для платных работ принимает порядковый номер, старый 6-значный код и полный CUID", () => {
  assert.deepEqual(requestIdMatch("1024"), { OR: [{ id: "1024" }, { number: 1024 }] })
  assert.deepEqual(requestIdMatch("№ 1024"), { OR: [{ id: "№ 1024" }, { number: 1024 }] })
  assert.deepEqual(requestIdMatch("#1024"), { OR: [{ id: "#1024" }, { number: 1024 }] })
  assert.deepEqual(requestIdMatch("FG536F"), { OR: [{ id: "FG536F" }, { id: { endsWith: "FG536F", mode: "insensitive" } }] })
  assert.deepEqual(requestIdMatch("cmabcdefghijklmnopqrstuvwx"), { id: "cmabcdefghijklmnopqrstuvwx" })
})

test("matchesRequestSearch ищет по номеру, коду и тексту в клиентских списках", () => {
  const item = {
    id: "cm0xyz1234567890abcdefFG536F",
    number: 1024,
    subject: "Протечка стояка в офисе 204",
    description: "Необходим выезд сантехника",
  }
  assert.equal(matchesRequestSearch(item, "1024"), true)
  assert.equal(matchesRequestSearch(item, "№ 1024"), true)
  assert.equal(matchesRequestSearch(item, "#1024"), true)
  assert.equal(matchesRequestSearch(item, "fg536f"), true)
  assert.equal(matchesRequestSearch(item, "протечка"), true)
  assert.equal(matchesRequestSearch(item, "1025"), false)
})

test("Excel-экспорт отчёта и шаблоны уведомлений выводят порядковый номер № 1024", () => {
  const rows: ReportRow[] = [
    {
      id: "cm0xyz1234567890abcdefFG536F",
      number: 1024,
      subject: "Заменить лампу",
      category: "ELECTRICAL",
      status: "DONE",
      createdAt: "2026-08-01T08:00:00.000Z",
      completedAt: "2026-08-01T10:00:00.000Z",
      slaDeadline: "2026-08-01T12:00:00.000Z",
      rating: 5,
      author: { id: "tenant-1", name: "Ирина Петрова" },
      assignee: { id: "employee-1", name: "Алексей Сидоров" },
      property: { id: "premise-1", label: "БЦ Этро, помещение 12" },
    },
  ]
  assert.equal(toReportExportRows(rows)[0]["Код заявки"], "№ 1024")

  const varsWithNumber = buildTemplateVariables(
    { type: "request.assigned", requestId: "req-1", assigneeId: "emp-1" },
    {
      id: "req-1",
      number: 1024,
      subject: "Протечка",
      authorId: "u-1",
      assigneeId: "emp-1",
      assigneeName: "Иван Мастер",
      departmentId: null,
      dueAt: null,
      status: "ASSIGNED",
      premiseLabel: "Корпус 1, офис 101",
    },
    "Asia/Novosibirsk",
  )
  assert.equal(
    renderTemplate(EVENT_DEFINITIONS["request.assigned"].defaults.title, varsWithNumber, TITLE_MAX_LENGTH),
    "Вам назначена заявка № 1024: Протечка",
  )

  // Совместимость со старыми/тестовыми контекстами без number
  const varsWithoutNumber = buildTemplateVariables(
    { type: "request.assigned", requestId: "req-1", assigneeId: "emp-1" },
    {
      id: "req-1",
      subject: "Протечка",
      authorId: "u-1",
      assigneeId: "emp-1",
      assigneeName: "Иван Мастер",
      departmentId: null,
      dueAt: null,
      status: "ASSIGNED",
      premiseLabel: "Корпус 1, офис 101",
    },
    "Asia/Novosibirsk",
  )
  assert.equal(
    renderTemplate(EVENT_DEFINITIONS["request.assigned"].defaults.title, varsWithoutNumber, TITLE_MAX_LENGTH),
    "Вам назначена заявка: Протечка",
  )
})

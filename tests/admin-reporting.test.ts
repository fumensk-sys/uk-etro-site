import assert from "node:assert/strict"
import { test } from "node:test"
import {
  buildReportMetrics,
  createReportRequestKey,
  getReportDayRange,
  getReportDayKey,
  isReportResultTooLarge,
  parseReportFilters,
  REPORT_MAX_ROWS,
} from "../lib/admin-reporting"

test("report calculates SLA, duration, rating and overdue", () => {
  const metrics = buildReportMetrics(
    [
      {
        status: "DONE",
        createdAt: new Date("2026-08-01T08:00:00Z"),
        completedAt: new Date("2026-08-01T10:00:00Z"),
        slaDeadline: new Date("2026-08-01T12:00:00Z"),
        rating: 5,
      },
      {
        status: "IN_PROGRESS",
        createdAt: new Date("2026-08-01T08:00:00Z"),
        completedAt: null,
        slaDeadline: new Date("2026-08-01T09:00:00Z"),
        rating: null,
      },
    ],
    new Date("2026-08-01T11:00:00Z"),
  )

  assert.deepEqual(metrics, {
    accepted: 2,
    closed: 1,
    rejected: 0,
    slaCompliancePercent: 100,
    averageCloseHours: 2,
    averageRating: 5,
    overdue: 1,
  })
})

test("SLA treats a DONE request without completion time as noncompliant", () => {
  const metrics = buildReportMetrics(
    [
      {
        status: "DONE",
        createdAt: new Date("2026-08-01T08:00:00Z"),
        completedAt: new Date("2026-08-01T10:00:00Z"),
        slaDeadline: new Date("2026-08-01T12:00:00Z"),
        rating: null,
      },
      {
        status: "DONE",
        createdAt: new Date("2026-08-01T08:00:00Z"),
        completedAt: null,
        slaDeadline: new Date("2026-08-01T12:00:00Z"),
        rating: null,
      },
    ],
    new Date("2026-08-01T13:00:00Z"),
  )

  assert.equal(metrics.closed, 2)
  assert.equal(metrics.slaCompliancePercent, 50)
})

test("report filters reject unallowlisted status and sort values", () => {
  assert.throws(
    () => parseReportFilters(new URLSearchParams("status=DROP_TABLE")),
    /Недопустимый фильтр status/,
  )
  assert.throws(
    () => parseReportFilters(new URLSearchParams("sortBy=password")),
    /Недопустимый фильтр sortBy/,
  )
})

test("report filters reject a calendar date that JavaScript would normalize", () => {
  assert.throws(
    () => parseReportFilters(new URLSearchParams("dateFrom=2026-02-31")),
    /Недопустимый фильтр dateFrom/,
  )
})

test("report boundaries and daily grouping use the Novosibirsk business day", () => {
  const instant = new Date("2026-08-01T17:30:00.000Z")
  const range = getReportDayRange("2026-08-02")

  assert.equal(getReportDayKey(instant), "2026-08-02")
  assert.equal(range.start.toISOString(), "2026-08-01T17:00:00.000Z")
  assert.equal(range.end.toISOString(), "2026-08-02T16:59:59.999Z")
  assert.equal(instant >= range.start && instant <= range.end, true)
})

test("report refuses a result that exceeds its documented maximum", () => {
  assert.equal(isReportResultTooLarge(REPORT_MAX_ROWS), false)
  assert.equal(isReportResultTooLarge(REPORT_MAX_ROWS + 1), true)
})

test("a new report generation invalidates an earlier response for the same query", () => {
  const query = "sortBy=createdAt&sortOrder=desc"

  assert.notEqual(createReportRequestKey(query, 1), createReportRequestKey(query, 2))
})

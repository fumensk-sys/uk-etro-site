import assert from "node:assert/strict"
import { test } from "node:test"
import { buildReportMetrics, parseReportFilters } from "../lib/admin-reporting"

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

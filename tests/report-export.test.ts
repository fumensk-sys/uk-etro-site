import assert from "node:assert/strict"
import { test } from "node:test"
import { toReportExportRows, type ReportRow } from "../lib/admin-reporting"

test("export preserves the exact filtered report rows without sensitive fields", () => {
  const rows: ReportRow[] = [
    {
      id: "request-1",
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

  assert.deepEqual(toReportExportRows(rows), [
    {
      "ID заявки": "request-1",
      Тема: "Заменить лампу",
      Категория: "Электрика",
      Статус: "Завершена",
      Объект: "БЦ Этро, помещение 12",
      Автор: "Ирина Петрова",
      Исполнитель: "Алексей Сидоров",
      Создана: "2026-08-01T08:00:00.000Z",
      "Срок SLA": "2026-08-01T12:00:00.000Z",
      Завершена: "2026-08-01T10:00:00.000Z",
      Оценка: 5,
    },
  ])
})

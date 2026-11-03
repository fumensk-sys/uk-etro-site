import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { getStage1Surface } from "../lib/stage1-surface"
import {
  filterHelpdeskHistory,
  helpdeskRequestAccessWhere,
  HELPDESK_STATUS_FILTERS,
} from "../lib/helpdesk-history"

test("status filter labels match TZ 4.2 and stay visible on empty data", () => {
  assert.deepEqual(
    HELPDESK_STATUS_FILTERS.map((item) => item.label),
    ["Все", "Новые", "В работе", "Выполнена", "Отклонена"],
  )
  assert.deepEqual(filterHelpdeskHistory([], "all"), [])
  const rows = [
    { id: "a", status: "new" },
    { id: "b", status: "in_progress" },
    { id: "c", status: "done" },
  ]
  assert.deepEqual(filterHelpdeskHistory(rows, "in_progress").map((row) => row.id), ["b"])
})

test("tenant list page always renders history heading, status chips and zero-state", () => {
  const source = readFileSync(join(process.cwd(), "app/dashboard/requests/page.tsx"), "utf8")
  assert.match(source, /История заявок/)
  assert.match(source, /HELPDESK_STATUS_FILTERS/)
  assert.match(source, /Заявок пока нет/)
  assert.match(source, /Создать заявку/)
  assert.doesNotMatch(source, /console\.log/)
})

test("tenant and admin request cards always render the comment feed and form", () => {
  for (const rel of ["app/dashboard/requests/[id]/page.tsx", "app/admin/requests/[id]/page.tsx"]) {
    const source = readFileSync(join(process.cwd(), rel), "utf8")
    assert.match(source, /RequestCommentFeed/, rel)
  }
  const feed = readFileSync(join(process.cwd(), "components/dashboard/request-comment-feed.tsx"), "utf8")
  assert.match(feed, /Комментарии/)
  assert.match(feed, /Комментариев пока нет/)
  assert.match(feed, /userRole/)
  assert.match(feed, /Textarea/)
})

test("employee and admin share helpdesk request access; tenant is author-only", () => {
  assert.deepEqual(helpdeskRequestAccessWhere("emp-1", "EMPLOYEE"), {})
  assert.deepEqual(helpdeskRequestAccessWhere("head-1", "DEPT_HEAD"), {})
  assert.deepEqual(helpdeskRequestAccessWhere("co-1", "CONTRACT_OFFICER"), {})
  assert.deepEqual(helpdeskRequestAccessWhere("adm-1", "ADMIN"), {})
  assert.deepEqual(helpdeskRequestAccessWhere("ten-1", "TENANT"), { authorId: "ten-1", isPlanned: false })
})

test("admin request card is on the helpdesk surface", () => {
  const decision = getStage1Surface("/admin/requests/req-1", "GET")
  assert.equal(decision.kind, "placeholder")
  if (decision.kind === "placeholder") {
    assert.equal(decision.capability, "helpdesk")
    assert.deepEqual(decision.requiredRoles, ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"])
  }
})

test("comment POST is same-origin, rate-limited and audited without PII", () => {
  const source = readFileSync(join(process.cwd(), "app/api/requests/[id]/comments/route.ts"), "utf8")
  assert.match(source, /requireSameOrigin/)
  assert.match(source, /consumeRateLimit/)
  assert.match(source, /COMMENT_ADDED/)
  // Доступ — общее правило видимости заявок (lib/access/requests.ts).
  assert.match(source, /requestAccessWhere/)
  assert.match(source, /requestId: id/)
  assert.doesNotMatch(source, /type: \"COMMENT_ADDED\"[\\s\\S]{0,120}comment:/)
})

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"

test("reports page is live with excel export and three charts", () => {
  const page = readFileSync(join(process.cwd(), "app/admin/reports/page.tsx"), "utf8")
  const client = readFileSync(join(process.cwd(), "app/admin/reports/reports-client.tsx"), "utf8")
  assert.match(page, /ReportsClient/)
  assert.doesNotMatch(page, /FeaturePlaceholder/)
  assert.match(client, /writeFileXLSX/)
  assert.match(client, /BarChart/)
  assert.match(client, /AreaChart/)
  assert.match(client, /PieChart/)
  assert.match(client, /\/api\/admin\/reports/)
})

test("rating page posts 1-5 after completion", () => {
  const source = readFileSync(join(process.cwd(), "app/rate-request/page.tsx"), "utf8")
  assert.match(source, /\/api\/requests\/\$\{id\}\/rating/)
  assert.match(source, /rating/)
  assert.doesNotMatch(source, /FeaturePlaceholder/)
})

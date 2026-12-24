import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"

const files = [
  "app/properties/properties-client.tsx",
  "app/properties/[id]/page.tsx",
  "app/admin/properties/page.tsx",
  "app/admin/requests/page.tsx",
  "components/marketing/property-gallery.tsx",
  "app/globals.css",
  "app/employee/layout.tsx",
  "app/employee/page.tsx",
  "app/employee/tasks/[id]/page.tsx",
  "app/employee/profile/page.tsx",
  "components/employee/bottom-nav.tsx",
  "components/employee/install-hint.tsx",
  "components/employee/task-actions.tsx",
  "components/employee/assign-sheet.tsx",
  "components/employee/photo-report.tsx",
  "components/employee/signature-pad.tsx",
  "components/employee/return-sheet.tsx",
  "app/employee/team/page.tsx",
  "app/employee/meters/employee-meters-client.tsx",
  "components/employee/offline-banner.tsx",
  "app/admin/work-types/page.tsx",
  "app/admin/availability/availability-client.tsx",
  "app/admin/meters/meters-client.tsx",
  "app/admin/meters/[id]/meter-card-client.tsx",
  "app/admin/tariffs/tariffs-client.tsx",
  "app/admin/charges/charges-client.tsx",
  "app/admin/charges/[id]/run-client.tsx",
  "app/dashboard/meters/tenant-meters-client.tsx",
  "components/meters/modal.tsx",
  "components/meters/reading-dialog.tsx",
]

test("object pages do not lock grids or widths above 320px", () => {
  for (const rel of files) {
    const source = readFileSync(join(process.cwd(), rel), "utf8")
    assert.doesNotMatch(source, /[^:\w-]grid-cols-[34]\b/, rel)
    const widths = [...source.matchAll(/w-\[(\d+)px\]/g)].map((match) => Number(match[1]))
    for (const width of widths) {
      assert.ok(width <= 320, `${rel} fixed width ${width}`)
    }
  }
})

test("images are globally capped and property gallery is 2-col on mobile", () => {
  const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8")
  assert.match(css, /img\s*\{[^}]*max-width:\s*100%/)
  const gallery = readFileSync(join(process.cwd(), "components/marketing/property-gallery.tsx"), "utf8")
  assert.match(gallery, /grid-cols-2/)
  const admin = readFileSync(join(process.cwd(), "app/admin/properties/page.tsx"), "utf8")
  assert.match(admin, /grid-cols-1/)
  const detail = readFileSync(join(process.cwd(), "app/properties/[id]/page.tsx"), "utf8")
  assert.match(detail, /fixed inset-x-0 bottom-0|sticky bottom/)
})

test("public catalog grid constrains its implicit track at 320px", () => {
  const catalog = readFileSync(join(process.cwd(), "app/properties/properties-client.tsx"), "utf8")
  assert.match(catalog, /grid grid-cols-1 gap-(?:5|6) sm:grid-cols-2/)
})

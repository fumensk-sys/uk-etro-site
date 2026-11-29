#!/usr/bin/env node
// Design Harness: запрет жёлтого цвета (ТЗ п. 2.1) в app/, components/, styles/.
// Логика детекции (Tailwind yellow/amber, hex/rgb/hsl/oklch, именованные цвета, зоны OKLCH)
// живёт в scripts/check-no-yellow.mjs — здесь только тонкая обёртка, чтобы не дублировать правила.
//
//   npm run design:no-yellow                 - app, components, styles
//   npm run design:no-yellow -- app/services - только указанные пути

import path from "node:path"
import { fileURLToPath } from "node:url"
import { scanTargets } from "../check-no-yellow.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const DESIGN_TARGETS = ["app", "components", "styles"]
const args = process.argv.slice(2)
const targets = args.length > 0 ? args : DESIGN_TARGETS

const { files, findings } = scanTargets(targets, root)

if (findings.length === 0) {
  console.log(`[design:no-yellow] OK: жёлтых оттенков нет (файлов: ${files}; пути: ${targets.join(", ")}).`)
  process.exit(0)
}

console.error("[design:no-yellow] FAIL: жёлтый цвет в интерфейсе запрещён (ТЗ п. 2.1):")
for (const finding of findings) {
  console.error(`  ${finding.file}:${finding.line}:${finding.column}  ${finding.match}  - ${finding.reason}`)
}
console.error("Замена: text-warning / bg-warning/10 (терракот) или графит (#e9e6dc / #4d5348). См. DESIGN.md, п. 1.")
process.exit(1)

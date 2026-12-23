#!/usr/bin/env node
// Design Harness Linter УК «ЭТРО»:
// 1) отсутствие жёлтых/янтарных цветов (делегирует в check-no-yellow.mjs);
// 2) отсутствие dark:-классов в app/ и прикладных components/;
// 3) отсутствие «дырявого» чисто-белого bg-white и холодных серых (slate/gray/zinc/neutral);
// 4) запрет font-bold / font-semibold рядом с font-display (Prata только 400);
// 5) запрет ярких небрендовых цветов графиков (синий/фиолетовый/розовый вне --chart-1..5);
// 6) запрет технических английских кодов и заглушек в видимом UI.
//
// Исключение для отдельной строки: комментарий `design-lint-ignore` с причиной.

import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { scanTargets as scanNoYellow } from "../check-no-yellow.mjs"

const DEFAULT_TARGETS = ["app", "components", "styles"]
const SKIPPED_DIRS = new Set(["node_modules", ".next", ".git", "generated"])
const EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css"])
const IGNORE_MARK = "design-lint-ignore"

const RULES = [
  {
    id: "no-dark-mode",
    message: "классы dark: запрещены (проект без тёмной темы)",
    skipUiPrimitives: true,
    pattern: /\bdark:[a-z0-9_/:[\]-]+/gi,
  },
  {
    id: "no-bg-white",
    message: "избегайте «дырявого» bg-white — используйте bg-card / surface-1 / surface-3",
    skipUiPrimitives: false,
    pattern: /\bbg-white(?:\/\d+)?\b/g,
  },
  {
    id: "no-cool-gray",
    message: "холодные серые slate/gray/zinc/neutral не сочетаются с тёплой бумагой #f7f5ef",
    skipUiPrimitives: false,
    pattern: /\b(?:bg|text|border|ring)-(?:slate|gray|zinc|neutral)-\d{2,3}(?:\/\d+)?\b/g,
  },
  {
    id: "no-prata-bold",
    message: "Prata (font-display) имеет одно начертание 400 — уберите font-bold/font-semibold",
    skipUiPrimitives: false,
    pattern: /(?:font-display[^"'\n`]*\bfont-(?:bold|semibold|extrabold)\b|\bfont-(?:bold|semibold|extrabold)\b[^"'\n`]*font-display)/g,
  },
  {
    id: "no-nonbrand-chart-hex",
    message: "небрендовый яркий цвет для графиков — используйте var(--chart-1..5)",
    skipUiPrimitives: false,
    pattern: /#(?:315fdf|0f9d76|7c3aed|db2777)\b/gi,
  },
  {
    id: "no-english-ui-leak",
    message: "запрещённый технический код или заглушка в интерфейсе",
    skipUiPrimitives: false,
    pattern: /(?:>\s*(?:FEATURE_DISABLED|APPROVED_PAID|APPROVED_BEFORE_PAYMENT|Lorem ipsum|Item 1)\s*<|\b(?:Lorem ipsum)\b)/g,
  },
  {
    id: "no-left-accent-stripe",
    message: "левые цветные полосы border-l-4 / before:w-1.5 запрещены — статус передаётся StatusBadge (иконка + подпись)",
    skipUiPrimitives: false,
    pattern: /\b(?:border-l-4|before:w-1\.5)\b/g,
  },
  {
    id: "no-tiny-font",
    message: "размер шрифта 10–11px слишком мелкий для пользователей 60+ — используйте text-xs (только для kbd/подвала) или text-sm",
    skipUiPrimitives: false,
    pattern: /\btext-\[(?:10|11)px\]/g,
  },
  {
    id: "no-transition-all",
    message: "transition-all запрещён — указывайте конкретные свойства (transition-colors, transition-transform, transition-[...])",
    skipUiPrimitives: false,
    pattern: /\btransition-all\b/g,
  },
  {
    id: "no-word-excel-email-ui",
    message: "используйте русские формулировки в видимом UI вместо «Word», «Excel», «email-адрес» / «email-алиас»",
    skipUiPrimitives: false,
    pattern: /(?:в Excel|Таблица Excel|Документ Word|email-адрес|email-алиас)/gi,
  },
]

function collectFiles(target, out) {
  let stat
  try {
    stat = statSync(target)
  } catch {
    return
  }
  if (stat.isDirectory()) {
    if (SKIPPED_DIRS.has(path.basename(target))) return
    for (const entry of readdirSync(target).sort()) {
      collectFiles(path.join(target, entry), out)
    }
  } else if (EXTENSIONS.has(path.extname(target).toLowerCase())) {
    out.push(target)
  }
}

export function lintDesignTargets(targets, root = process.cwd()) {
  const yellowResult = scanNoYellow(targets, root)
  const files = []
  for (const target of targets) {
    collectFiles(path.resolve(root, target), files)
  }

  const findings = yellowResult.findings.map((f) => ({
    ...f,
    rule: "no-yellow",
    message: f.reason,
  }))

  for (const file of files) {
    const rel = path.relative(root, file).replace(/\\/g, "/")
    if (rel.startsWith("styles/")) continue
    const isUiPrimitive = rel.startsWith("components/ui/")
    const lines = readFileSync(file, "utf8").split(/\r?\n/)
    lines.forEach((line, idx) => {
      if (line.includes(IGNORE_MARK)) return
      const trimmed = line.trim()
      if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return
      for (const rule of RULES) {
        if (rule.skipUiPrimitives && isUiPrimitive) continue
        rule.pattern.lastIndex = 0
        for (const match of line.matchAll(rule.pattern)) {
          findings.push({
            file: rel,
            line: idx + 1,
            column: (match.index ?? 0) + 1,
            match: match[0],
            rule: rule.id,
            message: rule.message,
          })
        }
      }
    })
  }

  return { files: files.length, findings }
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
  const args = process.argv.slice(2)
  const targets = args.length > 0 ? args : DEFAULT_TARGETS
  const { files, findings } = lintDesignTargets(targets, root)

  if (findings.length === 0) {
    console.log(`[design:lint] OK: нарушений дизайн-системы нет (проверено файлов: ${files}; пути: ${targets.join(", ")}).`)
    return 0
  }

  console.error(`[design:lint] FAIL: найдено нарушений: ${findings.length}`)
  for (const f of findings) {
    console.error(`  ${f.file}:${f.line}:${f.column} [${f.rule}] ${f.match} — ${f.message}`)
  }
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main()
}

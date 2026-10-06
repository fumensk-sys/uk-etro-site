#!/usr/bin/env node
// Проверка «интерфейс без жёлтого цвета» (TEAM.md, раздел 7; владелец: чат 7 QA).
//
//   node scripts/check-no-yellow.mjs              — app/, components/, styles/, lib/, public/
//   node scripts/check-no-yellow.mjs app/admin    — только указанные каталоги или файлы
//
// Ищет слова yellow и amber (в том числе классы Tailwind *-yellow-*, *-amber-*), цвета
// #hex, rgb(), hsl(), oklch() и именованные цвета CSS. Цвет считается жёлтым по тону OKLCH:
// 62–115° при насыщенности от 0.05 (жёлтый, янтарный, горчичный, хаки) или 57–62° при
// насыщенности от 0.12 (яркий янтарный, как amber-600 #d97706). Фирменная медь
// (#91562f, #b9794a, #c98e66 — тон 52–56°) и тёплые почти-серые фоны не ловятся.
// Строку с обоснованным исключением помечают комментарием `no-yellow-ignore` с причиной.
// Код выхода 1, если найден хотя бы один цвет.

import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

export const DEFAULT_TARGETS = ["app", "components", "styles", "lib", "public"]
export const YELLOW_ZONES = [
  { from: 62, to: 115, minChroma: 0.05 },
  { from: 57, to: 62, minChroma: 0.12 },
]
export const IGNORE_MARK = "no-yellow-ignore"

const SCANNED_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", ".scss", ".svg", ".html", ".json", ".webmanifest",
])
const STYLE_EXTENSIONS = new Set([".css", ".scss", ".svg", ".html"])
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".next", ".git", "generated"])

// Именованные цвета CSS тёплой части круга; жёлтые из них отберёт та же проверка тона.
const NAMED_COLORS = {
  yellow: "#ffff00",
  gold: "#ffd700",
  goldenrod: "#daa520",
  darkgoldenrod: "#b8860b",
  palegoldenrod: "#eee8aa",
  lightgoldenrodyellow: "#fafad2",
  lightyellow: "#ffffe0",
  lemonchiffon: "#fffacd",
  khaki: "#f0e68c",
  darkkhaki: "#bdb76b",
  olive: "#808000",
  yellowgreen: "#9acd32",
  greenyellow: "#adff2f",
  orange: "#ffa500",
  moccasin: "#ffe4b5",
  wheat: "#f5deb3",
  navajowhite: "#ffdead",
  burlywood: "#deb887",
  tan: "#d2b48c",
}

function srgbToLinear(channel) {
  const value = channel / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

/** sRGB 0–255 → OKLCH (l 0–1, c, h в градусах). */
export function rgbToOklch([red, green, blue]) {
  const r = srgbToLinear(red)
  const g = srgbToLinear(green)
  const b = srgbToLinear(blue)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bAxis = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const hue = (Math.atan2(bAxis, a) * 180) / Math.PI
  return { l: lightness, c: Math.hypot(a, bAxis), h: hue < 0 ? hue + 360 : hue }
}

export function isYellow({ c, h }) {
  return YELLOW_ZONES.some((zone) => h >= zone.from && h <= zone.to && c >= zone.minChroma)
}

export function hexToRgb(hex) {
  let digits = hex.replace(/^#/, "")
  if (digits.length === 3 || digits.length === 4) digits = [...digits.slice(0, 3)].map((d) => d + d).join("")
  digits = digits.slice(0, 6)
  return [0, 2, 4].map((index) => Number.parseInt(digits.slice(index, index + 2), 16))
}

function hslToRgb(hue, saturation, lightness) {
  const s = saturation / 100
  const l = lightness / 100
  const k = (n) => (n + hue / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return [f(0), f(8), f(4)].map((value) => Math.round(value * 255))
}

const number = String.raw`-?\d*\.?\d+(?:e-?\d+)?`
const RULES = [
  {
    name: "слово",
    pattern: /\b(?:yellow|amber)\b/gi,
    toColor: () => null,
  },
  {
    name: "hex",
    pattern: /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi,
    toColor: (match) => rgbToOklch(hexToRgb(match[0])),
  },
  {
    name: "rgb",
    pattern: new RegExp(String.raw`rgba?\(\s*(${number})(%?)[\s,]+(${number})(%?)[\s,]+(${number})(%?)[^)]*\)?`, "gi"),
    toColor: (match) => {
      const channels = [1, 3, 5].map((index) => Number(match[index]) * (match[index + 1] ? 2.55 : 1))
      return rgbToOklch(channels)
    },
  },
  {
    name: "hsl",
    pattern: new RegExp(String.raw`hsla?\(\s*(${number})(?:deg)?[\s,]+(${number})%[\s,]+(${number})%[^)]*\)?`, "gi"),
    toColor: (match) => rgbToOklch(hslToRgb(Number(match[1]), Number(match[2]), Number(match[3]))),
  },
  {
    name: "oklch",
    pattern: new RegExp(String.raw`oklch\(\s*(${number})(%?)\s+(${number})(%?)\s+(${number})(?:deg)?[^)]*\)?`, "gi"),
    toColor: (match) => ({
      l: Number(match[1]) / (match[2] ? 100 : 1),
      c: match[4] ? (Number(match[3]) / 100) * 0.4 : Number(match[3]),
      h: Number(match[5]),
    }),
  },
]

const namedInStyles = new RegExp(String.raw`(?<![\w-])(${Object.keys(NAMED_COLORS).join("|")})(?![\w-])`, "gi")
const namedInCode = new RegExp(String.raw`["'\`](${Object.keys(NAMED_COLORS).join("|")})["'\`]`, "gi")

function describe(color) {
  if (!color) return "запрещённое слово"
  return `тон ${color.h.toFixed(0)}°, насыщенность ${color.c.toFixed(3)}`
}

/** Находки в тексте одного файла: [{ line, column, match, reason }]. */
export function scanText(text, fileName = "file.tsx") {
  const findings = []
  const extension = path.extname(fileName).toLowerCase()
  const rules = [
    ...RULES,
    {
      name: "имя цвета",
      pattern: STYLE_EXTENSIONS.has(extension) ? namedInStyles : namedInCode,
      toColor: (match) => rgbToOklch(hexToRgb(NAMED_COLORS[match[1].toLowerCase()])),
    },
  ]
  const lines = text.split(/\r?\n/)
  lines.forEach((line, index) => {
    if (line.includes(IGNORE_MARK)) return
    for (const rule of rules) {
      for (const match of line.matchAll(rule.pattern)) {
        const color = rule.toColor(match)
        if (color && !isYellow(color)) continue
        findings.push({ line: index + 1, column: match.index + 1, match: match[0], reason: describe(color) })
      }
    }
  })
  return findings.sort((left, right) => left.line - right.line || left.column - right.column)
}

function collectFiles(target, files) {
  let stat
  try {
    stat = statSync(target)
  } catch {
    return
  }
  if (stat.isDirectory()) {
    if (SKIPPED_DIRECTORIES.has(path.basename(target))) return
    for (const entry of readdirSync(target).sort()) collectFiles(path.join(target, entry), files)
  } else if (SCANNED_EXTENSIONS.has(path.extname(target).toLowerCase())) {
    files.push(target)
  }
}

export function scanTargets(targets, root = process.cwd()) {
  const files = []
  for (const target of targets) collectFiles(path.resolve(root, target), files)
  const self = fileURLToPath(import.meta.url)
  const results = []
  for (const file of files) {
    if (file === self) continue
    for (const finding of scanText(readFileSync(file, "utf8"), file)) {
      results.push({ file: path.relative(root, file), ...finding })
    }
  }
  return { files: files.length, findings: results }
}

function main() {
  const targets = process.argv.slice(2).length > 0 ? process.argv.slice(2) : DEFAULT_TARGETS
  const { files, findings } = scanTargets(targets)
  if (findings.length === 0) {
    console.log(`Жёлтых и янтарных цветов нет (проверено файлов: ${files}).`)
    return 0
  }
  console.error("Жёлтые и янтарные цвета в интерфейсе (требование: без жёлтого):")
  for (const finding of findings) {
    console.error(`  ${finding.file}:${finding.line}:${finding.column}  ${finding.match}  — ${finding.reason}`)
  }
  console.error(
    `Найдено: ${findings.length}. Замените на цвета палитры из app/globals.css ` +
      `или отметьте строку комментарием ${IGNORE_MARK} с причиной.`,
  )
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main()
}

import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import { hexToRgb, isYellow, rgbToOklch, scanTargets, scanText } from "../scripts/check-no-yellow.mjs"

// Проверка «без жёлтого» (scripts/check-no-yellow.mjs, владелец: чат 7 QA).

const oklchOf = (hex: string) => rgbToOklch(hexToRgb(hex) as [number, number, number])

describe("check-no-yellow: граница жёлтого", () => {
  it("фирменная палитра из app/globals.css не считается жёлтой", () => {
    for (const hex of ["#2c4a33", "#91562f", "#b9794a", "#c98e66", "#a0481f", "#2e6b3e", "#2f5a75", "#f3f1e9", "#e3e9df", "#44614e", "#6e8b74"]) {
      assert.equal(isYellow(oklchOf(hex)), false, hex)
    }
  })

  it("жёлтые и янтарные оттенки Tailwind и CSS считаются жёлтыми", () => {
    for (const hex of ["#ffff00", "#ffd700", "#efb100", "#fe9a00", "#ffb900", "#d97706", "#f59e0b", "#eab308", "#808000", "#f0e68c"]) {
      assert.equal(isYellow(oklchOf(hex)), true, hex)
    }
  })

  it("оранжевый, красный и тёплые почти-белые не жёлтые", () => {
    for (const hex of ["#ff6900", "#f97316", "#dc2626", "#fff8e1", "#fafaf5", "#ffffff", "#000000"]) {
      assert.equal(isYellow(oklchOf(hex)), false, hex)
    }
  })
})

describe("check-no-yellow: поиск в тексте", () => {
  it("находит классы Tailwind, слова и цветовые функции", () => {
    const findings = scanText(
      [
        '<div className="bg-amber-100 text-yellow-700" />',
        "const chart = ['#2c4a33', '#fe9a00']",
        "color: rgb(254 154 0 / 50%);",
        "fill: hsl(48, 96%, 53%);",
        "--chart-4: oklch(0.828 0.189 84.429);",
        "style={{ color: 'gold' }}",
      ].join("\n"),
      "component.tsx",
    )
    assert.deepEqual(
      findings.map(({ line, match }) => [line, match]),
      [
        [1, "amber"],
        [1, "yellow"],
        [2, "#fe9a00"],
        [3, "rgb(254 154 0 / 50%)"],
        [4, "hsl(48, 96%, 53%)"],
        [5, "oklch(0.828 0.189 84.429)"],
        [6, "'gold'"],
      ],
    )
  })

  it("не реагирует на фирменные цвета, якоря и слова внутри идентификаторов", () => {
    const findings = scanText(
      [
        'href="#about"',
        "background: color-mix(in oklab, var(--brass) 20%, transparent);",
        "const isYellowish = false",
        "color: #91562f;",
        "border-color: oklch(0.5 0.02 90);",
      ].join("\n"),
      "styles.css",
    )
    assert.deepEqual(findings, [])
  })

  it("пропускает строку с пометкой no-yellow-ignore", () => {
    assert.deepEqual(scanText("const legacy = '#ffd700' // no-yellow-ignore: логотип партнёра", "x.ts"), [])
  })

  it("именованные цвета в CSS ищутся без кавычек", () => {
    const findings = scanText(".badge { color: gold; background: white; }", "badge.css")
    assert.deepEqual(findings.map((finding) => finding.match), ["gold"])
  })
})

describe("check-no-yellow: обход каталогов", () => {
  it("сканирует только исходники и пропускает node_modules", () => {
    const root = mkdtempSync(path.join(tmpdir(), "no-yellow-"))
    try {
      mkdirSync(path.join(root, "app", "node_modules"), { recursive: true })
      writeFileSync(path.join(root, "app", "page.tsx"), "export const color = '#ffd700'\n")
      writeFileSync(path.join(root, "app", "photo.png"), "#ffd700")
      writeFileSync(path.join(root, "app", "node_modules", "lib.js"), "export const color = '#ffd700'\n")
      const { files, findings } = scanTargets(["app", "missing"], root)
      assert.equal(files, 1)
      assert.deepEqual(findings.map(({ file, line }) => [file, line]), [[path.join("app", "page.tsx"), 1]])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

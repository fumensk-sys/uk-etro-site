// Сервер e2e на production-сборке (E2E_SERVER=build, см. tests/fixtures/env.ts). Его запускает
// Playwright из playwright.config.ts с окружением serverEnv() и останавливает после тестов.
// Сервер собирается и стартует так же, как на сервере заказчика, только на этой машине:
//
//   1. next build --webpack, как npm run build (пишет в .next);
//   2. scripts/package-standalone.mjs в .e2e/standalone-<флаги> — тот же пакет, что уходит на сервер;
//   3. scripts/start-standalone.mjs из пакета с NODE_ENV=production: проверка окружения
//      lib/runtime-config.mjs, затем server.js.
//
// База при сборке не нужна: корневой layout динамический, и страницы из базы при сборке не
// рендерятся. Миграции и сид выполняет сетап-проект Playwright, когда сервер уже запущен.
import { spawn } from "node:child_process"
import { rmSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const flags = process.env.E2E_FLAGS?.trim() === "production" ? "production" : "stage2"
const dest = join(root, ".e2e", `standalone-${flags}`)

function run(args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, stdio: "inherit", ...options })
    child.on("error", reject)
    child.on("exit", (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`${args.join(" ")}: ${signal ?? `код ${code}`}`))
    })
  })
}

async function main() {
  await run([join(root, "node_modules", "next", "dist", "bin", "next"), "build", "--webpack"])
  rmSync(dest, { recursive: true, force: true })
  await run([join(root, "scripts", "package-standalone.mjs"), dest])

  const server = spawn(process.execPath, [join(dest, "scripts", "start-standalone.mjs")], {
    cwd: dest,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production" },
  })
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal))
  server.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
}

main().catch((error) => {
  console.error(`Сервер e2e на сборке не запущен: ${error.message}`)
  process.exit(1)
})

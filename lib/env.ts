import { validateStage2Env, type Stage2Env } from "./stage2-env.mjs"

export { Stage2EnvError, type Stage2Env } from "./stage2-env.mjs"

// Типизированные переменные Этапа 2 (контракт платформы, раздел 10). Переменные Этапа 1
// (DATABASE_URL, APP_BASE_URL, каталоги) проверяет lib/runtime-config.mjs при старте.
// В production неверное значение останавливает старт: scripts/start-standalone.mjs →
// validateRuntimeConfig → validateStage2Env.
let cached: Stage2Env | null = null

export function getEnv(env: Record<string, string | undefined> = process.env): Stage2Env {
  if (env !== process.env) return validateStage2Env(env)
  cached ??= validateStage2Env(env)
  return cached
}

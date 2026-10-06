import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"

const eslintConfig = defineConfig([
  ...nextVitals,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".pgdata/**",
    // Отдельные пакеты со своими tsconfig и проверками (коннектор Exchange, чат 6).
    "services/**",
  ]),
])

export default eslintConfig

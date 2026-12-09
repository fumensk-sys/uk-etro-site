import { dirname } from "node:path"
import { fileURLToPath } from "node:url"

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  images: { unoptimized: true },
  outputFileTracingRoot: dirname(fileURLToPath(import.meta.url)),
  experimental: {
    viewTransition: true,
    staticGenerationMaxConcurrency: 1,
    staticGenerationMinPagesPerWorker: 1,
    // Next копирует тело запроса для proxy.ts и молча обрезает всё сверх лимита (по умолчанию 10 МБ).
    // Файлы до 30 МБ (lib/file-storage.ts) плюс поля формы; /api/ingest/* в proxy не попадает.
    proxyClientMaxBodySize: "32mb",
  },
  webpack: (config) => config,
}

export default nextConfig

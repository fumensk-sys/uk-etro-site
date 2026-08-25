export class RuntimeConfigError extends Error {
  code: string
}
export function validateRuntimeConfig(env?: Record<string, string | undefined>): {
  databaseUrl: string
  appBaseUrl: string
  uploadDir: string
  feedbackDir: string
  cacheDir: string
  catalogAssetDir: string
  hostname: string
  port: number
  releaseId: string
  trustProxy: boolean
  smtpConfigured: boolean
}

const envNames = {
  documents: "UKETRO_FEATURE_DOCUMENTS",
  helpdesk: "UKETRO_FEATURE_HELPDESK",
  adminProperties: "UKETRO_FEATURE_ADMIN_PROPERTIES",
  adminDocuments: "UKETRO_FEATURE_ADMIN_DOCUMENTS",
  leads: "UKETRO_FEATURE_LEADS",
  reports: "UKETRO_FEATURE_REPORTS",
  ratings: "UKETRO_FEATURE_RATINGS",
  excelExport: "UKETRO_FEATURE_EXCEL_EXPORT",
  landlord: "UKETRO_FEATURE_LANDLORD",
  oneC: "UKETRO_FEATURE_ONE_C",
  sbis: "UKETRO_FEATURE_SBIS",
  webhooks: "UKETRO_FEATURE_WEBHOOKS",
  dragAndDrop: "UKETRO_FEATURE_DRAG_AND_DROP",
  complexEmailTemplates: "UKETRO_FEATURE_COMPLEX_EMAIL_TEMPLATES",
  meters: "UKETRO_FEATURE_METERS",
  tenantNotifications: "UKETRO_FEATURE_TENANT_NOTIFICATIONS",
  tenantSettings: "UKETRO_FEATURE_TENANT_SETTINGS",
  // Этап 2: модули ТЗ № 2, выключены в production до приёмки модуля (контракт платформы, раздел 10).
  services: "UKETRO_FEATURE_SERVICES",
  inquiries: "UKETRO_FEATURE_INQUIRIES",
  employeeCabinet: "UKETRO_FEATURE_EMPLOYEE_CABINET",
  paidWorks: "UKETRO_FEATURE_PAID_WORKS",
  notifications: "UKETRO_FEATURE_NOTIFICATIONS",
  premiseAvailability: "UKETRO_FEATURE_PREMISE_AVAILABILITY",
  mail: "UKETRO_FEATURE_MAIL",
  ingest: "UKETRO_FEATURE_INGEST",
  migration: "UKETRO_FEATURE_MIGRATION",
  departments: "UKETRO_FEATURE_DEPARTMENTS",
  audit: "UKETRO_FEATURE_AUDIT",
  // Этап 3: интеграция ЭДО СБИС (Saby API), по умолчанию выключена (fail-closed).
  edoSbis: "UKETRO_FEATURE_EDO_SBIS",
  // PR-B: 1-уровневые подзадачи, соисполнители и зависимости BLOCKS, по умолчанию выключено (fail-closed).
  requestSubtasks: "UKETRO_FEATURE_REQUEST_SUBTASKS",
} as const

export type Capability = keyof typeof envNames

export const STAGE2_CAPABILITIES = [
  "services",
  "inquiries",
  "employeeCabinet",
  "paidWorks",
  "notifications",
  "premiseAvailability",
  "mail",
  "ingest",
  "migration",
  "departments",
  "audit",
] as const satisfies readonly Capability[]

export const STAGE3_CAPABILITIES = [
  "edoSbis",
  "requestSubtasks",
] as const satisfies readonly Capability[]

export function capabilityEnvName(name: Capability): string {
  return envNames[name]
}
export type CapabilityState = Readonly<{ enabled: boolean; reason: "stage-1" | "next-stage" }>

export function getCapability(
  name: Capability,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): CapabilityState {
  const enabled = env[envNames[name]] === "true"
  return { enabled, reason: enabled ? "stage-1" : "next-stage" }
}

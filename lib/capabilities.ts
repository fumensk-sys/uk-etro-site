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
  adminSettings: "UKETRO_FEATURE_ADMIN_SETTINGS",
  // 3.1 витрина услуг и обращения
  services: "UKETRO_FEATURE_SERVICES",
  inquiries: "UKETRO_FEATURE_INQUIRIES",
  // 3.4 платные дополнительные работы
  paidWorks: "UKETRO_FEATURE_PAID_WORKS",
} as const

export type Capability = keyof typeof envNames
export type CapabilityState = Readonly<{ enabled: boolean; reason: "stage-1" | "next-stage" }>

export function getCapability(
  name: Capability,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): CapabilityState {
  const enabled = env[envNames[name]] === "true"
  return { enabled, reason: enabled ? "stage-1" : "next-stage" }
}

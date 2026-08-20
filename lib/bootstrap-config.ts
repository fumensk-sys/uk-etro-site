export type BootstrapAdminConfig = {
  email: string
  password: string
  firstName: string
  lastName: string
  phone: string
}

type BootstrapEnvironment = Record<string, string | undefined>

function readRequiredValue(environment: BootstrapEnvironment, name: string) {
  const value = environment[name]
  if (!value || value.trim() === "") {
    throw new Error(`${name} is required`)
  }

  return value
}

export function readBootstrapAdminConfig(environment: BootstrapEnvironment): BootstrapAdminConfig {
  return {
    email: readRequiredValue(environment, "BOOTSTRAP_ADMIN_EMAIL").trim().toLowerCase(),
    password: readRequiredValue(environment, "BOOTSTRAP_ADMIN_PASSWORD"),
    firstName: readRequiredValue(environment, "BOOTSTRAP_ADMIN_FIRST_NAME").trim(),
    lastName: readRequiredValue(environment, "BOOTSTRAP_ADMIN_LAST_NAME").trim(),
    phone: readRequiredValue(environment, "BOOTSTRAP_ADMIN_PHONE").trim(),
  }
}

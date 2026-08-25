export type BootstrapAdminConfig = {
  email: string
  password: string
  firstName: string
  lastName: string
  phone: string
  role: "ADMIN"
}

type BootstrapEnvironment = Record<string, string | undefined>

function readRequiredValue(environment: BootstrapEnvironment, name: string) {
  const value = environment[name]
  if (!value || value.trim() === "") {
    throw new Error(`${name} is required`)
  }
  return value
}

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

export function readBootstrapAdminConfig(environment: BootstrapEnvironment): BootstrapAdminConfig {
  const email = readRequiredValue(environment, "BOOTSTRAP_ADMIN_EMAIL").trim().toLowerCase()
  const password = readRequiredValue(environment, "BOOTSTRAP_ADMIN_PASSWORD")
  const firstName = readRequiredValue(environment, "BOOTSTRAP_ADMIN_FIRST_NAME").trim()
  const lastName = readRequiredValue(environment, "BOOTSTRAP_ADMIN_LAST_NAME").trim()
  const phone = readRequiredValue(environment, "BOOTSTRAP_ADMIN_PHONE").trim()

  if (!isValidEmail(email)) {
    throw new Error("BOOTSTRAP_ADMIN_EMAIL is invalid")
  }
  if (firstName.length < 1 || lastName.length < 1) {
    throw new Error("BOOTSTRAP_ADMIN_FIRST_NAME is required")
  }
  if (password.length < 12) {
    throw new Error("BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters")
  }

  return { email, password, firstName, lastName, phone, role: "ADMIN" }
}

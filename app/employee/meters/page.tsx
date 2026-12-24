import { requireMeterScreen } from "@/lib/billing/page-access"
import { EmployeeMetersClient } from "./employee-meters-client"

export const dynamic = "force-dynamic"

/** Мобильный ввод показаний приборов учёта с обязательным фото для мастера и руководителя подразделения. */
export default async function EmployeeMetersPage() {
  const access = await requireMeterScreen(["EMPLOYEE", "DEPT_HEAD"])
  return <EmployeeMetersClient photoRequired={access.photoRequired} />
}

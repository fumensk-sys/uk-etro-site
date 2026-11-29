import { notFound } from "next/navigation"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { readConnectorSnapshot, type ConnectorSnapshot } from "@/lib/mail/read/connector-status"
import { ConnectorPanel } from "./connector-panel"

export const dynamic = "force-dynamic"

/** Панель Exchange-коннектора (ТЗ 3.6.10, сценарий 10): только администратор, флаг ingest. */
export default async function ConnectorPage() {
  if (!getCapability("ingest").enabled) notFound()
  const user = await getCurrentUserFromCookies()
  if (!user || user.role !== "ADMIN") notFound()

  let snapshot: ConnectorSnapshot | null = null
  let failure = ""
  try {
    snapshot = await readConnectorSnapshot()
  } catch {
    failure = "Не удалось прочитать состояние почтового шлюза из базы данных."
  }
  return <ConnectorPanel snapshot={snapshot} failure={failure} />
}

import { withMachine } from "@/lib/api/with-machine"
import { getRelayService } from "@/lib/notifications/email"
import { createRelayHandlers } from "@/lib/notifications/email/relay-routes"

const handlers = createRelayHandlers({ service: getRelayService })

export const POST = withMachine(handlers.result, { capability: "ingest", maxBodyBytes: 256 * 1024 })

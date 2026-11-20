import { withMachine } from "@/lib/api/with-machine"
import { getRelayService } from "@/lib/notifications/email"
import { createRelayHandlers } from "@/lib/notifications/email/relay-routes"

const handlers = createRelayHandlers({ service: getRelayService })

export const POST = withMachine(handlers.claim, { capability: "ingest", maxBodyBytes: 4096 })

import { withMachine } from "@/lib/api/with-machine"
import { ingestHandlers } from "@/lib/mail/ingest/production"

export const GET = withMachine(ingestHandlers.lookupMessage, { capability: "ingest" })

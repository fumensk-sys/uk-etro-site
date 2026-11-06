import { withMachine } from "@/lib/api/with-machine"
import { ingestHandlers } from "@/lib/mail/ingest/production"

export const PUT = withMachine(ingestHandlers.putBlob, { capability: "ingest" })

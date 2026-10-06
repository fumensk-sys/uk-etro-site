import { withMachine } from "@/lib/api/with-machine"
import { INGEST_JSON_MAX_BYTES, ingestHandlers } from "@/lib/mail/ingest/production"

export const POST = withMachine(ingestHandlers.postHeartbeat, { capability: "ingest", maxBodyBytes: INGEST_JSON_MAX_BYTES })

import { prisma } from "@/lib/prisma"
import { getUploadsDirectory } from "@/lib/file-storage"
import { createFsBlobStore } from "./blob-store"
import { createIngestHandlers } from "./handlers"
import { createPrismaIngestRepository } from "./prisma-repository"
import { MAX_JSON_BYTES } from "./http"
import { withMachine } from "./with-machine"

const handlers = createIngestHandlers({
  repo: createPrismaIngestRepository(prisma),
  blobs: createFsBlobStore(getUploadsDirectory),
})

const JSON_BODY_BYTES = MAX_JSON_BYTES

export const ingestRoutes = {
  postMessage: withMachine(handlers.postMessage, { capability: "ingest", maxBodyBytes: JSON_BODY_BYTES }),
  lookupMessage: withMachine(handlers.lookupMessage, { capability: "ingest" }),
  putBlob: withMachine<{ sha256: string }>(handlers.putBlob, { capability: "ingest" }),
  postHeartbeat: withMachine(handlers.postHeartbeat, { capability: "ingest", maxBodyBytes: JSON_BODY_BYTES }),
  postErrors: withMachine(handlers.postErrors, { capability: "ingest", maxBodyBytes: JSON_BODY_BYTES }),
}

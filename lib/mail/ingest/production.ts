import { prisma } from "@/lib/prisma"
import { getUploadsDirectory } from "@/lib/file-storage"
import { readMailboxTags } from "@/lib/mail/mailbox-tags-settings"
import { createFsBlobStore } from "./blob-store"
import { createIngestHandlers } from "./handlers"
import { MAX_JSON_BYTES } from "./http"
import { createPrismaIngestRepository } from "./prisma-repository"

// Обработчики API приёма с production-зависимостями. Маршруты app/api/ingest/v1/** оборачивают их
// в withMachine (lib/api/with-machine.ts): флаг ingest, токен, лимит частоты и тела.
export const ingestHandlers = createIngestHandlers({
  repo: createPrismaIngestRepository(prisma),
  blobs: createFsBlobStore(getUploadsDirectory),
  loadMailboxTags: () => readMailboxTags(prisma),
})

export const INGEST_JSON_MAX_BYTES = MAX_JSON_BYTES

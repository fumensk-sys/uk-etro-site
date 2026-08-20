import { SBIS_INTEGRATION_NOT_CONFIGURED } from "@/lib/edo-service"

/**
 * Delivery through СБИС is deliberately unavailable until the real adapter is
 * delivered. In particular, this must not mark a local document as sent.
 */
export async function sendDocumentToSbis(_documentId: string) {
  return {
    success: false as const,
    error: SBIS_INTEGRATION_NOT_CONFIGURED,
  }
}

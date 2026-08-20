import { createHmac, timingSafeEqual } from "node:crypto"
import type {
  EdoDocument,
  SbisDocumentStatus,
  SbisSendDocumentRequest,
  SbisSendDocumentResponse,
  SbisStatusResponse,
} from "./edo-types"

export const SBIS_INTEGRATION_NOT_CONFIGURED = "SBIS integration is not configured"

/**
 * СБИС не входит в текущую поставку. Адаптер намеренно не создаёт токены,
 * идентификаторы документов или успешные статусы до реальной интеграции.
 */
export async function sendDocumentToSbis(
  _request: SbisSendDocumentRequest,
): Promise<SbisSendDocumentResponse> {
  return {
    success: false,
    error: SBIS_INTEGRATION_NOT_CONFIGURED,
  }
}

export async function getDocumentStatus(
  _sbisDocumentId: string,
): Promise<SbisStatusResponse | null> {
  return null
}

export async function downloadSignedPdf(
  _sbisDocumentId: string,
): Promise<{ url: string } | null> {
  return null
}

export function isSbisWebhookConfigured(): boolean {
  return Boolean(process.env.SBIS_WEBHOOK_SECRET?.trim())
}

/** Validates a configured webhook secret; a missing secret is never accepted. */
export function verifySbisWebhook(signature: string, payload: string): boolean {
  const secret = process.env.SBIS_WEBHOOK_SECRET
  if (!secret?.trim() || !signature) return false

  const expected = createHmac("sha256", secret).update(payload).digest()
  const received = Buffer.from(signature, "hex")

  return received.length === expected.length && timingSafeEqual(received, expected)
}

/** Placeholder for a future real, persistent СБИС status processor. */
export async function processSbisWebhook(_payload: {
  documentId: string
  status: SbisDocumentStatus
  signedAt?: string
  signedPdfUrl?: string
  rejectionReason?: string
}): Promise<EdoDocument | null> {
  return null
}

export async function forceRefreshStatus(
  _sbisDocumentId: string,
): Promise<SbisStatusResponse | null> {
  return null
}

export async function manualStatusOverride(
  _documentId: string,
  _newStatus: SbisDocumentStatus,
  _reason: string,
): Promise<boolean> {
  return false
}

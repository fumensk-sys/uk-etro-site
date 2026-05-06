// СБИС ЭДО Service - Integration Layer
// This service handles all communication with СБИС API

import {
  SbisDocumentStatus,
  SbisSendDocumentRequest,
  SbisSendDocumentResponse,
  SbisStatusResponse,
  IntegrationLog,
  EdoDocument,
} from './edo-types'

// СБИС API Configuration
const SBIS_CONFIG = {
  baseUrl: process.env.NEXT_PUBLIC_SBIS_API_URL || 'https://api.sbis.ru/retail',
  appId: process.env.SBIS_APP_ID,
  appSecret: process.env.SBIS_APP_SECRET,
  webhookSecret: process.env.SBIS_WEBHOOK_SECRET,
}

// Token management (in production, this would be cached in Redis)
let cachedToken: { token: string; expiresAt: Date } | null = null

/**
 * Get СБИС OAuth token (Client Credentials Flow)
 * Tokens are cached and automatically refreshed
 */
export async function getSbisToken(): Promise<string> {
  // Check if we have a valid cached token
  if (cachedToken && cachedToken.expiresAt > new Date()) {
    return cachedToken.token
  }

  // In production, this would make a real API call
  // For now, we simulate the token retrieval
  const mockToken = {
    token: `sbis_${Date.now()}_${Math.random().toString(36).substring(7)}`,
    expiresAt: new Date(Date.now() + 3600000), // 1 hour
  }

  cachedToken = mockToken
  return mockToken.token
}

/**
 * Send document to СБИС for signing
 * Implements retry logic with exponential backoff
 */
export async function sendDocumentToSbis(
  request: SbisSendDocumentRequest,
  maxRetries = 3
): Promise<SbisSendDocumentResponse> {
  let lastError: Error | null = null

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const token = await getSbisToken()

      // In production, this would be a real API call:
      // const formData = new FormData()
      // formData.append('document', request.documentFile)
      // formData.append('type', request.documentType)
      // formData.append('counterparty_inn', request.counterpartyInn)
      // formData.append('counterparty_email', request.counterpartyEmail)
      
      // const response = await fetch(`${SBIS_CONFIG.baseUrl}/documents`, {
      //   method: 'POST',
      //   headers: {
      //     'Authorization': `Bearer ${token}`,
      //   },
      //   body: formData,
      // })

      // Simulate API response
      const sbisDocumentId = `SBIS-${Date.now()}-${Math.random().toString(36).substring(7).toUpperCase()}`

      // Log the integration
      await logIntegration({
        service: 'sbis',
        direction: 'outgoing',
        endpoint: '/documents',
        requestBody: {
          documentType: request.documentType,
          counterpartyInn: request.counterpartyInn,
          counterpartyEmail: request.counterpartyEmail,
        },
        responseBody: { documentId: sbisDocumentId },
        httpStatus: 200,
        success: true,
        documentId: sbisDocumentId,
      })

      return {
        success: true,
        documentId: sbisDocumentId,
      }
    } catch (error) {
      lastError = error as Error
      
      // Exponential backoff
      const delay = Math.pow(2, attempt) * 1000
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }

  // Log the error
  await logIntegration({
    service: 'sbis',
    direction: 'outgoing',
    endpoint: '/documents',
    success: false,
    errorMessage: lastError?.message || 'Неизвестная ошибка',
  })

  return {
    success: false,
    error: lastError?.message || 'Не удалось отправить документ после нескольких попыток',
  }
}

/**
 * Get document signing status from СБИС
 * Used for polling mechanism
 */
export async function getDocumentStatus(
  sbisDocumentId: string
): Promise<SbisStatusResponse | null> {
  try {
    const token = await getSbisToken()

    // In production, this would be a real API call:
    // const response = await fetch(
    //   `${SBIS_CONFIG.baseUrl}/documents/${sbisDocumentId}/status`,
    //   {
    //     headers: {
    //       'Authorization': `Bearer ${token}`,
    //     },
    //   }
    // )

    // Simulate random status for demo
    const statuses: SbisDocumentStatus[] = ['sent', 'pending_signature', 'signed']
    const randomStatus = statuses[Math.floor(Math.random() * statuses.length)]

    return {
      documentId: sbisDocumentId,
      status: randomStatus,
      signedAt: randomStatus === 'signed' ? new Date().toISOString() : undefined,
    }
  } catch (error) {
    console.error('Error getting document status:', error)
    return null
  }
}

/**
 * Download signed PDF from СБИС
 */
export async function downloadSignedPdf(
  sbisDocumentId: string
): Promise<{ url: string } | null> {
  try {
    const token = await getSbisToken()

    // In production, this would download the actual signed PDF
    // const response = await fetch(
    //   `${SBIS_CONFIG.baseUrl}/documents/${sbisDocumentId}/pdf`,
    //   {
    //     headers: {
    //       'Authorization': `Bearer ${token}`,
    //     },
    //   }
    // )

    return {
      url: `/signed-documents/${sbisDocumentId}.pdf`,
    }
  } catch (error) {
    console.error('Error downloading signed PDF:', error)
    return null
  }
}

/**
 * Verify webhook signature from СБИС
 */
export function verifySbisWebhook(
  signature: string,
  payload: string
): boolean {
  // In production, verify using HMAC-SHA256
  // const crypto = require('crypto')
  // const expectedSignature = crypto
  //   .createHmac('sha256', SBIS_CONFIG.webhookSecret)
  //   .update(payload)
  //   .digest('hex')
  // return signature === expectedSignature

  return true // Demo mode
}

/**
 * Process incoming webhook from СБИС
 */
export async function processSbisWebhook(payload: {
  documentId: string
  status: SbisDocumentStatus
  signedAt?: string
  signedPdfUrl?: string
  rejectionReason?: string
}): Promise<EdoDocument | null> {
  try {
    await logIntegration({
      service: 'sbis',
      direction: 'incoming',
      endpoint: '/webhooks/sbis/document-status',
      requestBody: payload,
      httpStatus: 200,
      success: true,
      documentId: payload.documentId,
    })

    // In production, update the document in the database
    // const document = await db.documents.update({
    //   where: { sbisDocumentId: payload.documentId },
    //   data: {
    //     sbisStatus: payload.status,
    //     signedAt: payload.signedAt,
    //     signedPdfUrl: payload.signedPdfUrl,
    //   },
    // })

    return null // Would return updated document
  } catch (error) {
    console.error('Error processing webhook:', error)
    return null
  }
}

/**
 * Log integration activity
 */
async function logIntegration(log: Omit<IntegrationLog, 'id' | 'createdAt'>): Promise<void> {
  const entry: IntegrationLog = {
    id: `log-${Date.now()}`,
    ...log,
    createdAt: new Date().toISOString(),
  }

  // In production, save to database
  console.log('[СБИС Integration Log]', entry)
}

/**
 * Force refresh document status (for admin manual override)
 */
export async function forceRefreshStatus(
  sbisDocumentId: string
): Promise<SbisStatusResponse | null> {
  return getDocumentStatus(sbisDocumentId)
}

/**
 * Manually update document status (admin override for sync issues)
 */
export async function manualStatusOverride(
  documentId: string,
  newStatus: SbisDocumentStatus,
  reason: string
): Promise<boolean> {
  try {
    await logIntegration({
      service: 'sbis',
      direction: 'outgoing',
      endpoint: '/admin/manual-override',
      requestBody: {
        documentId,
        newStatus,
        reason,
        overrideType: 'manual',
      },
      httpStatus: 200,
      success: true,
      documentId,
    })

    // In production, update database
    return true
  } catch (error) {
    console.error('Error in manual override:', error)
    return false
  }
}

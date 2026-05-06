import { NextRequest, NextResponse } from 'next/server'
import { verifySbisWebhook, processSbisWebhook } from '@/lib/edo-service'
import { SbisDocumentStatus } from '@/lib/edo-types'

// СБИС Webhook handler
// Receives document status updates from СБИС

export async function POST(request: NextRequest) {
  try {
    // Get the raw body and signature
    const body = await request.text()
    const signature = request.headers.get('X-Sbis-Signature') || ''

    // Verify webhook authenticity
    if (!verifySbisWebhook(signature, body)) {
      console.error('[СБИС Webhook] Неверная подпись')
      return NextResponse.json(
        { error: 'Недействительная подпись.' },
        { status: 401 }
      )
    }

    // Parse the payload
    const payload = JSON.parse(body) as {
      event_type: 'document_status_changed'
      document_id: string
      status: string
      signed_at?: string
      signed_pdf_url?: string
      rejection_reason?: string
    }

    // Validate required fields
    if (!payload.document_id || !payload.status) {
      return NextResponse.json(
        { error: 'Не заполнены обязательные поля.' },
        { status: 400 }
      )
    }

    // Map СБИС status to our internal status
    const statusMapping: Record<string, SbisDocumentStatus> = {
      'waiting': 'sent',
      'pending_sign': 'pending_signature',
      'signed': 'signed',
      'rejected': 'rejected',
      'error': 'error',
    }

    const internalStatus = statusMapping[payload.status] || 'error'

    // Process the webhook
    await processSbisWebhook({
      documentId: payload.document_id,
      status: internalStatus,
      signedAt: payload.signed_at,
      signedPdfUrl: payload.signed_pdf_url,
      rejectionReason: payload.rejection_reason,
    })

    console.log(`[СБИС Webhook] Processed status update for document ${payload.document_id}: ${internalStatus}`)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[СБИС Webhook] Error processing webhook:', error)
    return NextResponse.json(
      { error: 'Внутренняя ошибка сервера.' },
      { status: 500 }
    )
  }
}

// Health check endpoint
export async function GET() {
  return NextResponse.json({
    status: 'ok',
    service: 'sbis-webhook',
    timestamp: new Date().toISOString(),
  })
}

'use client'

import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Separator } from '@/components/ui/separator'
import {
  FileText,
  Send,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Download,
  RefreshCw,
  Loader2,
  Shield,
  ExternalLink,
} from 'lucide-react'
import { EdoDocument, sbisStatusConfig, SbisDocumentStatus } from '@/lib/edo-types'

interface DocumentSigningDialogProps {
  document: EdoDocument | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSendToSign: (documentId: string) => Promise<boolean>
  onRefreshStatus: (documentId: string) => Promise<void>
  onDownload: (documentId: string) => void
  userRole: 'tenant' | 'admin'
}

export function DocumentSigningDialog({
  document,
  open,
  onOpenChange,
  onSendToSign,
  onRefreshStatus,
  onDownload,
  userRole,
}: DocumentSigningDialogProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  if (!document) return null

  const statusConfig = sbisStatusConfig[document.sbisStatus]

  const handleSendToSign = async () => {
    setIsLoading(true)
    setError(null)
    setSuccess(null)

    try {
      const result = await onSendToSign(document.id)
      if (result) {
        setSuccess('Документ успешно отправлен на подписание в СБИС')
      } else {
        setError('Не удалось отправить документ. Попробуйте позже.')
      }
    } catch {
      setError('Произошла ошибка при отправке документа')
    } finally {
      setIsLoading(false)
    }
  }

  const handleRefreshStatus = async () => {
    setIsLoading(true)
    setError(null)

    try {
      await onRefreshStatus(document.id)
    } catch {
      setError('Не удалось обновить статус')
    } finally {
      setIsLoading(false)
    }
  }

  const getStatusIcon = (status: SbisDocumentStatus) => {
    switch (status) {
      case 'draft':
      case 'not_sent':
        return <FileText className="h-5 w-5 text-gray-500" />
      case 'sent':
        return <Send className="h-5 w-5 text-blue-500" />
      case 'pending_signature':
        return <Clock className="h-5 w-5 text-amber-500" />
      case 'signed':
        return <CheckCircle2 className="h-5 w-5 text-emerald-500" />
      case 'rejected':
        return <XCircle className="h-5 w-5 text-red-500" />
      case 'error':
        return <AlertTriangle className="h-5 w-5 text-red-500" />
    }
  }

  const documentTypeLabels: Record<string, string> = {
    contract: 'Договор',
    addendum: 'Дополнительное соглашение',
    act: 'Акт',
    invoice: 'Счет',
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-primary" />
            Электронное подписание
          </DialogTitle>
          <DialogDescription>
            Управление электронной подписью документа через СБИС
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-3 rounded-lg border p-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                  <FileText className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <p className="font-medium">{document.title}</p>
                  <p className="text-sm text-muted-foreground">
                    {documentTypeLabels[document.type]} • Версия {document.version}
                  </p>
                </div>
              </div>
              <Badge className={statusConfig.color}>
                {statusConfig.label}
              </Badge>
            </div>

            <Separator />

            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-muted-foreground">Создан</p>
                <p className="font-medium">
                  {new Date(document.createdAt).toLocaleDateString('ru-RU', {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                </p>
              </div>
              {document.signedAt && (
                <div>
                  <p className="text-muted-foreground">Подписан</p>
                  <p className="font-medium">
                    {new Date(document.signedAt).toLocaleDateString('ru-RU', {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </p>
                </div>
              )}
              {document.sbisDocumentId && (
                <div className="col-span-2">
                  <p className="text-muted-foreground">ID в СБИС</p>
                  <p className="font-mono text-sm">{document.sbisDocumentId}</p>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-lg bg-muted/50 p-4">
            {getStatusIcon(document.sbisStatus)}
            <div>
              <p className="font-medium">{statusConfig.label}</p>
              <p className="text-sm text-muted-foreground">{statusConfig.description}</p>
            </div>
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {success && (
            <Alert className="border-emerald-200 bg-emerald-50 text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              <AlertDescription>{success}</AlertDescription>
            </Alert>
          )}

          {document.errorMessage && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>
                <strong>Ошибка СБИС:</strong> {document.errorMessage}
              </AlertDescription>
            </Alert>
          )}

          <div className="rounded-lg border p-4">
            <h4 className="mb-3 font-medium">Процесс подписания</h4>
            <div className="space-y-2">
              {[
                { step: 1, label: 'Отправка', done: !['draft', 'not_sent'].includes(document.sbisStatus) },
                {
                  step: 2,
                  label: 'Ожидание подписи',
                  done: ['pending_signature', 'signed'].includes(document.sbisStatus),
                },
                { step: 3, label: 'Подписание', done: document.sbisStatus === 'signed' },
              ].map((item) => (
                <div
                  key={item.step}
                  className="flex items-center gap-3 text-sm"
                >
                  <div
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium ${
                      item.done
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-gray-100 text-gray-500'
                    }`}
                  >
                    {item.done ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      item.step
                    )}
                  </div>
                  <span className={item.done ? 'text-emerald-700' : 'text-muted-foreground'}>
                    {item.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter className="flex-col gap-2 sm:flex-row">
          <Button variant="outline" onClick={() => onDownload(document.id)}>
            <Download className="mr-2 h-4 w-4" />
            Скачать
          </Button>

          {['sent', 'pending_signature'].includes(document.sbisStatus) && (
            <Button
              variant="outline"
              onClick={handleRefreshStatus}
              disabled={isLoading}
            >
              {isLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              Обновить статус
            </Button>
          )}

          {['draft', 'not_sent'].includes(document.sbisStatus) && userRole === 'admin' && (
            <Button onClick={handleSendToSign} disabled={isLoading}>
              {isLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-2 h-4 w-4" />
              )}
              Отправить на подпись
            </Button>
          )}

          {statusConfig.canResend && userRole === 'admin' && (
            <Button onClick={handleSendToSign} disabled={isLoading}>
              {isLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              Отправить повторно
            </Button>
          )}

          {statusConfig.canSign && userRole === 'tenant' && (
            <Button className="gap-2">
              <ExternalLink className="h-4 w-4" />
              Подписать в СБИС
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

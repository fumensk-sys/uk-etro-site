'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  FileText,
  Download,
  Eye,
  Clock,
  User,
  CheckCircle2,
  History,
} from 'lucide-react'
import { DocumentVersion, sbisStatusConfig } from '@/lib/edo-types'

interface DocumentVersionHistoryProps {
  versions: DocumentVersion[]
  currentVersion: number
  onViewVersion: (versionId: string) => void
  onDownloadVersion: (versionId: string) => void
}

export function DocumentVersionHistory({
  versions,
  currentVersion,
  onViewVersion,
  onDownloadVersion,
}: DocumentVersionHistoryProps) {
  const sortedVersions = [...versions].sort((a, b) => b.version - a.version)

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <History className="h-5 w-5" />
          История версий
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ScrollArea className="h-[300px] pr-4">
          <div className="space-y-4">
            {sortedVersions.map((version, index) => {
              const isCurrentVersion = version.version === currentVersion
              const statusConfig = sbisStatusConfig[version.status]

              return (
                <div
                  key={version.id}
                  className={`relative rounded-lg border p-4 ${
                    isCurrentVersion ? 'border-primary bg-primary/5' : ''
                  }`}
                >
                  {index < sortedVersions.length - 1 && (
                    <div className="absolute -bottom-4 left-6 h-4 w-px bg-border" />
                  )}

                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div
                        className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full ${
                          isCurrentVersion
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted'
                        }`}
                      >
                        {isCurrentVersion ? (
                          <CheckCircle2 className="h-5 w-5" />
                        ) : (
                          <FileText className="h-5 w-5" />
                        )}
                      </div>

                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">Версия {version.version}</span>
                          {isCurrentVersion && (
                            <Badge variant="default" className="text-xs">
                              Текущая
                            </Badge>
                          )}
                        </div>

                        <div className="mt-1 flex items-center gap-3 text-sm text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5" />
                            {new Date(version.createdAt).toLocaleDateString('ru-RU', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <span className="flex items-center gap-1">
                            <User className="h-3.5 w-3.5" />
                            {version.createdBy}
                          </span>
                        </div>

                        {version.comment && (
                          <p className="mt-2 text-sm text-muted-foreground">
                            {version.comment}
                          </p>
                        )}

                        <div className="mt-2">
                          <Badge className={statusConfig.color}>
                            {statusConfig.label}
                          </Badge>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => onViewVersion(version.id)}
                        title="Просмотреть"
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => onDownloadVersion(version.id)}
                        title="Скачать"
                      >
                        <Download className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}

            {versions.length === 0 && (
              <div className="flex flex-col items-center justify-center py-8 text-center text-muted-foreground">
                <History className="mb-2 h-8 w-8" />
                <p>История версий пуста</p>
              </div>
            )}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  )
}

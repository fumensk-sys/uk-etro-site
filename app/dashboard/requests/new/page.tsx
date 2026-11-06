'use client'

import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Upload, X, CheckCircle2, FileText, ImageIcon } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getRequestCategoryLabel } from '@/lib/labels'
import { siteConfig } from '@/lib/site-config'
import type { SerializedTemplate, TemplateField } from '@/lib/request-templates'

type PremiseOption = {
  id: string
  number: string
  floor: number
  area: number
  monthlyRent: number
  title: string
  address: string
}

type ContractOption = {
  id: string
  contractNumber: string
  premise: PremiseOption | null
}

// ТЗ 4.2 и 3.1.4: фото и документы. Тип окончательно проверяет сервер по содержимому файла.
const MAX_FILES = 10
const MAX_FILE_SIZE = 10 * 1024 * 1024
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const ACCEPT = `image/jpeg,image/png,application/pdf,${DOCX_MIME},.jpg,.jpeg,.png,.pdf,.docx`
const ALLOWED_EXTENSION = /\.(jpe?g|png|pdf|docx)$/i
const isDocument = (file: File) => /\.(pdf|docx)$/i.test(file.name) || file.type === 'application/pdf' || file.type === DOCX_MIME

export default function NewRequestPage() {
  const router = useRouter()
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [selectedPremiseId, setSelectedPremiseId] = useState('')
  const [hasPremise, setHasPremise] = useState(true)
  const [priority, setPriority] = useState('medium')
  const [subject, setSubject] = useState('')
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [uploadNote, setUploadNote] = useState('')
  const [failedUploads, setFailedUploads] = useState<string[]>([])
  const [createdId, setCreatedId] = useState('')
  const [contracts, setContracts] = useState<ContractOption[]>([])
  const [isLoadingContracts, setIsLoadingContracts] = useState(true)
  const [templates, setTemplates] = useState<SerializedTemplate[]>([])
  const [templateId, setTemplateId] = useState('')

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        setIsLoadingContracts(true)
        setError('')

        const [contractsResponse, templatesResponse] = await Promise.all([
          fetch('/api/helpdesk/premises', { cache: 'no-store' }),
          fetch('/api/request-templates', { cache: 'no-store' }),
        ])

        const contractsData = await contractsResponse.json().catch(() => ({}))
        const templatesData = await templatesResponse.json().catch(() => ({}))

        if (!contractsResponse.ok) {
          setError(contractsData.error || 'Не удалось загрузить помещения')
          return
        }

        if (cancelled) return

        const nextPremises = (contractsData.premises || []) as { id: string; title: string; address: string }[]
        const nextContracts = nextPremises.map((premise) => ({
          id: premise.id,
          premise: { id: premise.id, title: premise.title, address: premise.address },
        })) as ContractOption[]
        setContracts(nextContracts)
        setSelectedPremiseId((current) => current || nextPremises[0]?.id || '')
        setHasPremise(nextPremises.length > 0)

        const nextTemplates = (templatesData.templates || []) as SerializedTemplate[]
        setTemplates(nextTemplates)
        setTemplateId((current) => current || nextTemplates[0]?.id || '')
      } catch {
        if (!cancelled) setError('Не удалось загрузить данные формы')
      } finally {
        if (!cancelled) setIsLoadingContracts(false)
      }
    }

    void load()

    return () => {
      cancelled = true
    }
  }, [])

  const activeTemplate = useMemo(
    () => templates.find((template) => template.id === templateId),
    [templates, templateId],
  )

  const templateFields: TemplateField[] = activeTemplate?.fields ?? []

  function selectTemplate(nextId: string) {
    setTemplateId(nextId)
    setFieldValues({})
  }

  useEffect(() => {
    // Если часть файлов не загрузилась, остаёмся на экране с перечнем, чтобы арендатор это увидел.
    if (!isSubmitted || failedUploads.length > 0) return

    const timer = window.setTimeout(() => {
      router.push('/dashboard/requests')
      router.refresh()
    }, 1200)

    return () => window.clearTimeout(timer)
  }, [isSubmitted, failedUploads.length, router])

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const incoming = Array.from(e.target.files ?? [])
    e.target.value = ''

    const problems: string[] = []
    const valid = incoming.filter((file) => {
      if (!ALLOWED_EXTENSION.test(file.name)) {
        problems.push(`«${file.name}»: допустимы фото JPG и PNG и документы PDF и DOCX.`)
        return false
      }
      if (file.size > MAX_FILE_SIZE) {
        problems.push(`«${file.name}»: файл больше 10 МБ.`)
        return false
      }
      return true
    })

    // Сверх десяти файлов не добавляем, но и не отбрасываем молча: называем, какие не вошли.
    const accepted = valid.slice(0, Math.max(MAX_FILES - files.length, 0))
    const skipped = valid.slice(accepted.length)
    if (skipped.length > 0) {
      problems.push(
        `К заявке можно приложить не больше ${MAX_FILES} файлов. Не добавлены: ${skipped.map((file) => `«${file.name}»`).join(', ')}.`,
      )
    }
    if (problems.length > 0) setError(problems.join(' '))

    setFiles([...files, ...accepted])
  }

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index))
  }

  const buildDescription = () => {
    const lines = templateFields
      .map((field) => {
        const value = fieldValues[field.key]?.trim()
        return value ? `${field.label}: ${value}` : null
      })
      .filter(Boolean)

    return lines.join('\n')
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setIsLoading(true)
    setError('')

    try {
      if (!selectedPremiseId) {
        setError('Выберите объект с доступным помещением')
        return
      }

      const missingField = templateFields.find(
        (field) => field.required && !fieldValues[field.key]?.trim(),
      )

      if (missingField) {
        setError(`Заполните поле «${missingField.label}»`)
        return
      }

      const description = buildDescription()

      if (!description) {
        setError('Заполните поля заявки')
        return
      }

      const response = await fetch('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          premiseId: selectedPremiseId,
          type: activeTemplate?.category ?? 'GENERAL',
          priority,
          subject: subject.trim(),
          description,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        setError(data.error || 'Не удалось создать заявку')
        return
      }

      // ТЗ 4.2 и 3.1.4: фото и документы грузим после создания заявки
      const requestId = data.request?.id as string | undefined
      const failed: string[] = []

      if (requestId && files.length > 0) {
        setUploadNote(`Загрузка файлов: 0 из ${files.length}…`)

        let uploaded = 0
        for (const file of files) {
          const formData = new FormData()
          formData.append('file', file)

          // Заявка уже создана: обрыв связи на файле — это незагруженный файл, а не ошибка создания,
          // иначе арендатор отправит заявку ещё раз и получит дубль.
          try {
            const uploadResponse = await fetch(`/api/requests/${requestId}/attachments`, {
              method: 'POST',
              body: formData,
            })

            if (uploadResponse.ok) {
              uploaded += 1
              setUploadNote(`Загрузка файлов: ${uploaded} из ${files.length}…`)
            } else {
              const uploadError = await uploadResponse.json().catch(() => ({})) as { error?: string }
              failed.push(`«${file.name}»: ${uploadError.error || 'не удалось загрузить'}`)
            }
          } catch {
            failed.push(`«${file.name}»: связь прервалась, файл не загружен`)
          }
        }
      }

      setCreatedId(requestId ?? '')
      setFailedUploads(failed)
      setIsSubmitted(true)
    } catch {
      setError('Не удалось создать заявку')
    } finally {
      setIsLoading(false)
      setUploadNote('')
    }
  }

  if (isSubmitted) {
    return (
      <div className="space-y-6">
        <Link
          href="/dashboard/requests"
          className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Вернуться к заявкам
        </Link>

        <Card className="max-w-2xl mx-auto">
          <CardContent className="flex flex-col items-center justify-center pt-12 pb-12 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-success/10">
              <CheckCircle2 className="h-8 w-8 text-success" />
            </div>
            <h2 className="mt-4 text-xl font-semibold">Заявка создана</h2>
            {failedUploads.length > 0 ? (
              <div className="mt-2 max-w-md space-y-2 text-sm" data-testid="new-request-failed-uploads">
                <p className="text-destructive">Не все файлы загрузились:</p>
                <ul className="space-y-1 text-left text-muted-foreground">
                  {failedUploads.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <p className="text-muted-foreground">Заявка отправлена без этих файлов. Откройте заявку и приложите их ещё раз.</p>
              </div>
            ) : (
              <p className="mt-2 max-w-sm text-muted-foreground">
                Ваша заявка успешно отправлена. Сейчас откроется список заявок с обновлёнными
                данными.
              </p>
            )}
            <div className="mt-6 flex gap-3">
              {createdId ? (
                <Button variant="outline" asChild>
                  <Link href={`/dashboard/requests/${createdId}`}>Открыть заявку</Link>
                </Button>
              ) : null}
              <Button variant="outline" asChild>
                <Link href="/dashboard/requests">Все заявки</Link>
              </Button>
              <Button asChild>
                <Link href="/dashboard">На главную</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/dashboard/requests"
          className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Вернуться к заявкам
        </Link>
        <h1 className="mt-4 font-display text-3xl tracking-tight">Новая заявка</h1>
        <p className="mt-1 text-muted-foreground">Опишите вашу проблему или запрос</p>
      </div>

      {!hasPremise ? (
        <p className="rounded-xl border border-border px-4 py-3 text-sm text-muted-foreground">
          Помещение не привязано — обратитесь к администратору: {siteConfig.phone}
        </p>
      ) : null}

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Создание заявки</CardTitle>
          <CardDescription>
            Выберите тип обращения — форма подстроится под выбранный шаблон
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            {error && (
              <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {error}
              </div>
            )}

            {/* Radix Select внутри <form> сбрасывает значение в «», если значение и пункты появляются
                в одном рендере: скрытый native select ещё без <option>. Поэтому после загрузки списки
                монтируются заново (key), и объект с типом обращения подставляются сразу. */}
            <div className="grid gap-6 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="property">Объект *</Label>
                <Select
                  key={isLoadingContracts ? 'premise-loading' : 'premise-ready'}
                  value={selectedPremiseId}
                  onValueChange={setSelectedPremiseId}
                  disabled={isLoadingContracts}
                >
                  <SelectTrigger id="property" className="w-full">
                    <SelectValue placeholder="Выберите объект" />
                  </SelectTrigger>
                  <SelectContent>
                    {contracts
                      .filter((contract) => contract.premise)
                      .map((contract) => (
                        <SelectItem key={contract.premise!.id} value={contract.premise!.id}>
                          {contract.premise!.title}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
                {selectedPremiseId && (
                  <p className="text-xs text-muted-foreground">
                    {contracts.find((contract) => contract.premise?.id === selectedPremiseId)?.premise?.address}
                  </p>
                )}
                {!isLoadingContracts && contracts.length === 0 && (
                  <p className="text-xs text-destructive">
                    У вас пока нет доступных помещений
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="template">Тип обращения *</Label>
                <Select
                  key={isLoadingContracts ? 'template-loading' : 'template-ready'}
                  value={templateId}
                  onValueChange={selectTemplate}
                  disabled={isLoadingContracts}
                >
                  <SelectTrigger id="template" className="w-full">
                    <SelectValue placeholder="Выберите тип" />
                  </SelectTrigger>
                  <SelectContent>
                    {templates.map((template) => (
                      <SelectItem key={template.id} value={template.id}>
                        {template.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {activeTemplate && (
                  <p className="text-xs text-muted-foreground">
                    Категория: {getRequestCategoryLabel(activeTemplate.category)}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="priority">Приоритет</Label>
              <Select value={priority} onValueChange={setPriority}>
                <SelectTrigger id="priority" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="high">Высокий (срочно)</SelectItem>
                  <SelectItem value="medium">Средний</SelectItem>
                  <SelectItem value="low">Низкий</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="subject">Тема *</Label>
              <Input
                id="subject"
                placeholder="Кратко опишите проблему"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                required
              />
            </div>

            {/* Поля из шаблона заявки (ТЗ 4.3: редактор шаблонов) */}
            {templateFields.map((field) => (
              <div key={field.key} className="space-y-2">
                <Label htmlFor={`field-${field.key}`}>
                  {field.label} {field.required ? '*' : ''}
                </Label>
                {field.type === 'textarea' ? (
                  <Textarea
                    id={`field-${field.key}`}
                    rows={4}
                    required={field.required}
                    value={fieldValues[field.key] ?? ''}
                    onChange={(e) =>
                      setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                  />
                ) : field.type === 'select' ? (
                  <Select
                    value={fieldValues[field.key] ?? ''}
                    onValueChange={(value) =>
                      setFieldValues((prev) => ({ ...prev, [field.key]: value }))
                    }
                  >
                    <SelectTrigger id={`field-${field.key}`} className="w-full">
                      <SelectValue placeholder="Выберите вариант" />
                    </SelectTrigger>
                    <SelectContent>
                      {(field.options ?? []).map((option) => (
                        <SelectItem key={option} value={option}>
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={`field-${field.key}`}
                    type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
                    required={field.required}
                    value={fieldValues[field.key] ?? ''}
                    onChange={(e) =>
                      setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                  />
                )}
              </div>
            ))}

            <div className="space-y-2">
              <Label>Фото и документы ({files.length} из {MAX_FILES})</Label>
              <div className="rounded-lg border border-dashed p-6">
                <div className="flex flex-col items-center text-center">
                  <Upload className="h-8 w-8 text-muted-foreground" />
                  <p className="mt-2 text-sm text-muted-foreground">
                    До {MAX_FILES} файлов: фото проблемы, акт, письмо или схема
                  </p>
                  <label className="mt-2">
                    <input
                      type="file"
                      multiple
                      className="sr-only"
                      onChange={handleFileChange}
                      accept={ACCEPT}
                      disabled={files.length >= MAX_FILES}
                      data-testid="new-request-files"
                    />
                    <span className="cursor-pointer text-sm font-medium text-primary hover:underline">
                      выберите файлы
                    </span>
                  </label>
                  <p className="mt-1 text-xs text-muted-foreground">JPG, PNG, PDF или DOCX, до 10 МБ каждый</p>
                </div>
              </div>

              {files.length > 0 && (
                <div className="mt-3 space-y-2">
                  {files.map((file, index) => (
                    <div
                      key={`${file.name}-${index}`}
                      className="flex items-center justify-between rounded-lg border px-3 py-2"
                    >
                      <span className="flex min-w-0 items-center gap-2 text-sm">
                        {isDocument(file) ? (
                          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <ImageIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="truncate">{file.name}</span>
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => removeFile(index)}
                        aria-label={`Убрать файл ${file.name}`}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {uploadNote && <p className="text-xs text-muted-foreground">{uploadNote}</p>}
            </div>

            <div className="flex gap-3 pt-4">
              <Button type="submit" disabled={isLoading || !selectedPremiseId}>
                {isLoading ? 'Отправка…' : 'Создать заявку'}
              </Button>
              <Button type="button" variant="outline" asChild>
                <Link href="/dashboard/requests">Отмена</Link>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}

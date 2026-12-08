'use client'

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ArrowLeft, CircleCheck, RotateCw } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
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
import { Reveal } from '@/components/ui/motion'
import { StickyHeader } from '@/components/tenant/sticky-header'
import { requestNumber } from '@/components/tenant/request-number'
import {
  createUploadItem,
  FilePicker,
  MAX_FILES,
  uploadFile,
  UploadList,
  validateIncoming,
  type UploadItem,
} from '@/components/tenant/upload'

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

// Поля формы крупные: высота 48 px, текст 16 px (iOS не приближает экран при фокусе).
const FIELD = 'h-12 text-base md:text-base'
const TRIGGER = 'h-12 w-full text-base data-[size=default]:h-12'

export default function NewRequestPage() {
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [items, setItems] = useState<UploadItem[]>([])
  const [selectedPremiseId, setSelectedPremiseId] = useState('')
  const [hasPremise, setHasPremise] = useState(true)
  const [priority, setPriority] = useState('medium')
  const [subject, setSubject] = useState('')
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)
  const [createdId, setCreatedId] = useState('')
  const [createdNumber, setCreatedNumber] = useState<number | null>(null)
  const [contracts, setContracts] = useState<ContractOption[]>([])
  const [isLoadingContracts, setIsLoadingContracts] = useState(true)
  const [templates, setTemplates] = useState<SerializedTemplate[]>([])
  const [templateId, setTemplateId] = useState('')

  const load = useCallback(async () => {
    try {
      setIsLoadingContracts(true)
      setError('')
      setLoadFailed(false)

      const [contractsResponse, templatesResponse] = await Promise.all([
        fetch('/api/helpdesk/premises', { cache: 'no-store' }),
        fetch('/api/request-templates', { cache: 'no-store' }),
      ])

      const contractsData = await contractsResponse.json().catch(() => ({}))
      const templatesData = await templatesResponse.json().catch(() => ({}))

      if (!contractsResponse.ok) {
        setError(contractsData.error || 'Не удалось загрузить помещения')
        setLoadFailed(true)
        return
      }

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
      setError('Не удалось загрузить данные формы. Проверьте соединение.')
      setLoadFailed(true)
    } finally {
      setIsLoadingContracts(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- справочники формы грузятся при открытии
    void load()
  }, [load])

  // До формы проверяем, есть ли помещение с действующим договором: иначе заявку не принять.
  const noContract = !isLoadingContracts && !loadFailed && !hasPremise

  const activeTemplate = useMemo(
    () => templates.find((template) => template.id === templateId),
    [templates, templateId],
  )

  const templateFields: TemplateField[] = activeTemplate?.fields ?? []

  function selectTemplate(nextId: string) {
    setTemplateId(nextId)
    setFieldValues({})
  }

  const patchItem = (key: string, change: Partial<UploadItem>) =>
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)))

  const handlePick = (incoming: File[]) => {
    const { accepted, problems } = validateIncoming(incoming, items.length)
    setError(problems.join(' '))
    if (accepted.length > 0) setItems((current) => [...current, ...accepted.map(createUploadItem)])
  }

  const removeItem = (key: string) => setItems((current) => current.filter((item) => item.key !== key))

  const buildDescription = () => {
    const lines = templateFields
      .map((field) => {
        const value = fieldValues[field.key]?.trim()
        return value ? `${field.label}: ${value}` : null
      })
      .filter(Boolean)

    return lines.join('\n')
  }

  // Заявка уже создана: обрыв связи на файле — это незагруженный файл, а не ошибка создания,
  // иначе арендатор отправит заявку ещё раз и получит дубль.
  const sendFile = async (requestId: string, item: UploadItem) => {
    patchItem(item.key, { status: 'uploading', progress: 0, error: undefined })
    const result = await uploadFile(`/api/requests/${requestId}/attachments`, item.file, (progress) =>
      patchItem(item.key, { progress }),
    )
    patchItem(item.key, result.ok ? { status: 'done', progress: 100 } : { status: 'failed', error: result.error })
    return result.ok
  }

  const retryFile = async (key: string) => {
    const item = items.find((entry) => entry.key === key)
    if (item && createdId) await sendFile(createdId, item)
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
      setCreatedId(requestId ?? '')
      setCreatedNumber(typeof data.request?.number === 'number' ? data.request.number : null)

      if (requestId) {
        for (const item of items) await sendFile(requestId, item)
      }
      setIsSubmitted(true)
    } catch {
      setError('Не удалось создать заявку. Проверьте соединение и повторите.')
    } finally {
      setIsLoading(false)
    }
  }

  if (isSubmitted) {
    const failedUploads = items.filter((item) => item.status === 'failed')
    return (
      <div className="mx-auto max-w-2xl space-y-6">
        <Link
          href="/dashboard/requests"
          className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Вернуться к заявкам
        </Link>

        <Reveal trigger="mount">
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-10 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-success/10">
                <CircleCheck className="h-8 w-8 text-success" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-xl font-semibold">Заявка создана</h2>
              {createdId ? (
                <p className="mt-3 rounded-full border bg-background-secondary px-4 py-1.5 text-sm" data-testid="new-request-number">
                  Номер заявки: <span className="font-mono text-base font-semibold tracking-wider tabular-nums">№ {requestNumber(createdNumber, createdId)}</span>
                </p>
              ) : null}
              {failedUploads.length > 0 ? (
                <div className="mt-4 w-full max-w-md space-y-3 text-left text-sm" data-testid="new-request-failed-uploads">
                  <p className="text-center text-destructive" role="alert">Не все файлы загрузились:</p>
                  <UploadList items={items} onRetry={(key) => void retryFile(key)} />
                  <p className="text-center text-muted-foreground">
                    Заявка отправлена. Нажмите «Повторить» или приложите файлы позже в карточке заявки.
                  </p>
                </div>
              ) : (
                <p className="mt-2 max-w-sm text-muted-foreground">
                  Мы приняли заявку и передали её в работу. Статус и сроки видны в карточке заявки.
                </p>
              )}
              <div className="mt-6 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
                {createdId ? (
                  <Button size="lg" asChild>
                    <Link href={`/dashboard/requests/${createdId}`}>Открыть заявку</Link>
                  </Button>
                ) : null}
                <Button variant="outline" size="lg" asChild>
                  <Link href="/dashboard/requests">Все заявки</Link>
                </Button>
                <Button variant="outline" size="lg" asChild>
                  <Link href="/dashboard">На главную</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </Reveal>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <StickyHeader>
        <PageHeader
          backHref="/dashboard/requests"
          backLabel="Вернуться к заявкам"
          title="Новая заявка"
          description="Опишите проблему или запрос: мы передадим его исполнителю."
        />
      </StickyHeader>

      {noContract ? (
        <div role="status" data-testid="new-request-no-contract" className="rounded-xl border border-border bg-card px-4 py-4 text-sm">
          <p className="font-medium">Подать заявку пока нельзя: нет помещения с действующим договором.</p>
          <p className="mt-1 text-muted-foreground">
            Обратитесь в УК: <a className="text-primary underline-offset-4 hover:underline" href="tel:+73832787251">{siteConfig.phone}</a>
          </p>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className={noContract ? 'hidden' : 'space-y-6'} aria-busy={isLoading}>
        <Card>
          <CardHeader>
            <CardTitle>Помещение и вид работ</CardTitle>
            <CardDescription>Выберите тип обращения — форма подстроится под выбранный шаблон</CardDescription>
          </CardHeader>
          <CardContent>
            {/* Radix Select внутри <form> сбрасывает значение в «», если значение и пункты появляются
                в одном рендере: скрытый native select ещё без <option>. Поэтому после загрузки списки
                монтируются заново (key), и объект с типом обращения подставляются сразу. */}
            <div className="grid gap-5 sm:grid-cols-2 [&>*]:min-w-0">
              <div className="space-y-2">
                <Label htmlFor="property">Объект *</Label>
                {isLoadingContracts ? <Skeleton variant="shimmer" className="h-12 w-full rounded-lg" /> : null}
                <Select
                  key={isLoadingContracts ? 'premise-loading' : 'premise-ready'}
                  value={selectedPremiseId}
                  onValueChange={setSelectedPremiseId}
                  disabled={isLoadingContracts || isLoading}
                >
                  <SelectTrigger id="property" className={isLoadingContracts ? 'sr-only' : TRIGGER}>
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
                {!isLoadingContracts && !loadFailed && contracts.length === 0 && (
                  <p className="text-xs text-destructive">
                    У вас пока нет доступных помещений
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="template">Тип обращения *</Label>
                {isLoadingContracts ? <Skeleton variant="shimmer" className="h-12 w-full rounded-lg" /> : null}
                <Select
                  key={isLoadingContracts ? 'template-loading' : 'template-ready'}
                  value={templateId}
                  onValueChange={selectTemplate}
                  disabled={isLoadingContracts || isLoading}
                >
                  <SelectTrigger id="template" className={isLoadingContracts ? 'sr-only' : TRIGGER}>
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

              <div className="space-y-2">
                <Label htmlFor="priority">Приоритет</Label>
                <Select value={priority} onValueChange={setPriority} disabled={isLoading}>
                  <SelectTrigger id="priority" className={TRIGGER}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="high">Высокий (срочно)</SelectItem>
                    <SelectItem value="medium">Средний</SelectItem>
                    <SelectItem value="low">Низкий</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Что случилось</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="subject">Тема *</Label>
              <Input
                id="subject"
                className={FIELD}
                placeholder="Кратко опишите проблему"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                disabled={isLoading}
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
                    className="min-h-32 text-base md:text-base"
                    rows={5}
                    required={field.required}
                    disabled={isLoading}
                    value={fieldValues[field.key] ?? ''}
                    onChange={(e) =>
                      setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                  />
                ) : field.type === 'select' ? (
                  <Select
                    value={fieldValues[field.key] ?? ''}
                    disabled={isLoading}
                    onValueChange={(value) =>
                      setFieldValues((prev) => ({ ...prev, [field.key]: value }))
                    }
                  >
                    <SelectTrigger id={`field-${field.key}`} className={TRIGGER}>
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
                    className={`${FIELD} tabular-nums`}
                    type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
                    required={field.required}
                    disabled={isLoading}
                    value={fieldValues[field.key] ?? ''}
                    onChange={(e) =>
                      setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                  />
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Фото и документы</CardTitle>
            <CardDescription>
              <span className="tabular-nums">{items.length} из {MAX_FILES}</span> · фото проблемы, акт, письмо или схема
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <FilePicker
              onPick={handlePick}
              disabled={isLoading || items.length >= MAX_FILES}
              filesTestId="new-request-files"
              cameraTestId="new-request-camera"
            />
            <UploadList items={items} onRemove={removeItem} busy={isLoading} />
          </CardContent>
        </Card>

        <div className="sticky bottom-0 z-20 -mx-4 space-y-2 border-t bg-background/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          {error ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
              <span className="min-w-0 flex-1">{error}</span>
              {loadFailed ? (
                <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
                  <RotateCw /> Повторить
                </Button>
              ) : null}
            </div>
          ) : null}
          <div className="flex gap-3 sm:justify-end">
            <Button type="button" variant="outline" size="lg" asChild>
              <Link href="/dashboard/requests">Отмена</Link>
            </Button>
            <Button type="submit" size="lg" disabled={isLoading || !selectedPremiseId} className="flex-1 sm:min-w-48 sm:flex-none">
              {isLoading
                ? items.some((item) => item.status === 'uploading')
                  ? `Загрузка файлов: ${items.filter((item) => item.status === 'done').length} из ${items.length}…`
                  : 'Отправка…'
                : 'Создать заявку'}
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}

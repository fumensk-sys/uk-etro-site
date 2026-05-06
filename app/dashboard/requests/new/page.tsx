'use client'

import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Upload, X, CheckCircle2 } from 'lucide-react'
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
import { requestCategories } from '@/lib/mock-data'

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

export default function NewRequestPage() {
  const router = useRouter()
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [selectedPremiseId, setSelectedPremiseId] = useState('')
  const [priority, setPriority] = useState('medium')
  const [category, setCategory] = useState(requestCategories[0] ?? 'GENERAL')
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const [contracts, setContracts] = useState<ContractOption[]>([])
  const [isLoadingContracts, setIsLoadingContracts] = useState(true)

  useEffect(() => {
    let cancelled = false

    const loadContracts = async () => {
      try {
        setIsLoadingContracts(true)
        setError('')

        const response = await fetch('/api/contracts', { cache: 'no-store' })
        const data = await response.json()

        if (!response.ok) {
          setError(data.error || 'Не удалось загрузить договоры')
          return
        }

        const nextContracts = (data.contracts || []) as ContractOption[]

        if (!cancelled) {
          setContracts(nextContracts)
          setSelectedPremiseId((current) => current || nextContracts[0]?.premise?.id || '')
        }
      } catch {
        if (!cancelled) {
          setError('Не удалось загрузить договоры')
        }
      } finally {
        if (!cancelled) {
          setIsLoadingContracts(false)
        }
      }
    }

    loadContracts()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!isSubmitted) return

    const timer = window.setTimeout(() => {
      router.push('/dashboard/requests')
      router.refresh()
    }, 300)

    return () => window.clearTimeout(timer)
  }, [isSubmitted, router])

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      setFiles((prev) => [...prev, ...Array.from(e.target.files || [])])
    }
  }

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index))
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

      const response = await fetch('/api/requests', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          premiseId: selectedPremiseId,
          type: category,
          priority,
          subject: subject.trim(),
          description: description.trim(),
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        setError(data.error || 'Не удалось создать заявку')
        return
      }

      console.log('[dashboard/requests/new] created request', data.request)
      setIsSubmitted(true)
    } catch {
      setError('Не удалось создать заявку')
    } finally {
      setIsLoading(false)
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
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-green-500/10">
              <CheckCircle2 className="h-8 w-8 text-green-600" />
            </div>
            <h2 className="mt-4 text-xl font-semibold">Заявка создана</h2>
            <p className="mt-2 max-w-sm text-muted-foreground">
              Ваша заявка успешно отправлена. Сейчас откроется список заявок с обновлёнными
              данными.
            </p>
            <div className="mt-6 flex gap-3">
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
        <h1 className="mt-4 text-2xl font-bold tracking-tight sm:text-3xl">Новая заявка</h1>
        <p className="mt-1 text-muted-foreground">Опишите вашу проблему или запрос</p>
      </div>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Создание заявки</CardTitle>
          <CardDescription>
            Заполните форму для создания заявки на обслуживание
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            {error && (
              <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {error}
              </div>
            )}

            <div className="grid gap-6 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="property">Объект *</Label>
                <Select
                  value={selectedPremiseId}
                  onValueChange={setSelectedPremiseId}
                  disabled={isLoadingContracts}
                >
                  <SelectTrigger>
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
                <Label htmlFor="category">Категория *</Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger>
                    <SelectValue placeholder="Выберите категорию" />
                  </SelectTrigger>
                  <SelectContent>
                    {requestCategories.map((item) => (
                      <SelectItem key={item} value={item}>
                        {item}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="priority">Приоритет</Label>
              <Select value={priority} onValueChange={setPriority}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="high">Высокий (срочно)</SelectItem>
                  <SelectItem value="medium">Средний</SelectItem>
                  <SelectItem value="low">Низкий</SelectItem>
                </SelectContent>
              </Select>
              {!isLoadingContracts && !selectedPremiseId && (
                <p className="text-xs text-destructive">
                  В выбранном объекте нет доступных помещений
                </p>
              )}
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

            <div className="space-y-2">
              <Label htmlFor="description">Описание *</Label>
              <Textarea
                id="description"
                placeholder="Подробно опишите проблему или запрос..."
                rows={5}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
              />
            </div>

            <div className="space-y-2">
              <Label>Вложения</Label>
              <div className="rounded-lg border border-dashed p-6">
                <div className="flex flex-col items-center text-center">
                  <Upload className="h-8 w-8 text-muted-foreground" />
                  <p className="mt-2 text-sm text-muted-foreground">
                    Перетащите файлы сюда или
                  </p>
                  <label className="mt-2">
                    <input
                      type="file"
                      multiple
                      className="sr-only"
                      onChange={handleFileChange}
                      accept="image/*,.pdf,.doc,.docx"
                    />
                    <span className="cursor-pointer text-sm font-medium text-primary hover:underline">
                      выберите файлы
                    </span>
                  </label>
                  <p className="mt-1 text-xs text-muted-foreground">
                    PNG, JPG, PDF до 32MB
                  </p>
                </div>
              </div>

              {files.length > 0 && (
                <div className="mt-3 space-y-2">
                  {files.map((file, index) => (
                    <div
                      key={index}
                      className="flex items-center justify-between rounded-lg border px-3 py-2"
                    >
                      <span className="truncate text-sm">{file.name}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => removeFile(index)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex gap-3 pt-4">
              <Button type="submit" disabled={isLoading || !selectedPremiseId}>
                {isLoading ? 'Отправка...' : 'Создать заявку'}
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

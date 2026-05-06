"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Mail, Phone, MapPin, Clock, Send, CheckCircle2, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb } from "@/components/Breadcrumb"

const contactInfo = [
  { icon: Phone, title: "Телефон", value: "+7 (495) 123-45-67", href: "tel:+74951234567" },
  { icon: Mail, title: "Email", value: "info@uk-etro.ru", href: "mailto:info@uk-etro.ru" },
  { icon: MapPin, title: "Адрес", value: "г. Новосибирск, ул. Примерная, д. 1", href: "#map" },
  { icon: Clock, title: "Режим работы", value: "Пн-Пт: 9:00 - 18:00", href: null },
]

export default function ContactsPage() {
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [subject, setSubject] = useState("")

  useEffect(() => {
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("topic") === "demo") {
      setSubject("Запрос на демо")
    }
  }, [])

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setIsLoading(true)
    await new Promise((resolve) => setTimeout(resolve, 1000))
    setIsLoading(false)
    setIsSubmitted(true)
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className="flex-1">
        <div className="border-b bg-muted/30">
          <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
            <Breadcrumb
              items={[
                { label: "Главная", href: "/" },
                { label: "Контакты" },
              ]}
            />
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Контакты</h1>
            <p className="mt-2 text-lg text-muted-foreground">
              Свяжитесь с нами любым удобным способом
            </p>
          </div>
        </div>

        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="grid gap-12 lg:grid-cols-2">
            <div>
              <Card>
                <CardHeader>
                  <CardTitle>Напишите нам</CardTitle>
                </CardHeader>
                <CardContent>
                  {isSubmitted ? (
                    <div className="flex flex-col items-center justify-center py-8 text-center">
                      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
                        <CheckCircle2 className="h-8 w-8 text-primary" />
                      </div>
                      <h3 className="mt-4 text-lg font-semibold">Сообщение отправлено</h3>
                      <p className="mt-2 text-muted-foreground">
                        Мы свяжемся с вами в ближайшее время
                      </p>
                      <Button variant="outline" className="mt-6" onClick={() => setIsSubmitted(false)}>
                        Отправить ещё
                      </Button>
                    </div>
                  ) : (
                    <form onSubmit={handleSubmit} className="space-y-4">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label htmlFor="name">Имя *</Label>
                          <Input id="name" placeholder="Иван Иванов" required />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="company">Компания (необязательно)</Label>
                          <Input id="company" placeholder="ООО Компания" />
                        </div>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label htmlFor="email">Email *</Label>
                          <Input id="email" type="email" placeholder="ivan@example.com" required />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="phone">Телефон *</Label>
                          <Input id="phone" type="tel" placeholder="+7 (999) 123-45-67" required />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="subject">Тема (необязательно)</Label>
                        <Input
                          id="subject"
                          placeholder="Чем мы можем помочь?"
                          value={subject}
                          onChange={(e) => setSubject(e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="message">Сообщение *</Label>
                        <Textarea
                          id="message"
                          placeholder="Опишите ваш вопрос или запрос..."
                          rows={5}
                          required
                        />
                      </div>
                      <Button type="submit" className="w-full" disabled={isLoading}>
                        {isLoading ? (
                          "Отправка..."
                        ) : (
                          <>
                            <Send className="mr-2 h-4 w-4" />
                            Отправить сообщение
                          </>
                        )}
                      </Button>
                    </form>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="space-y-8">
              <div className="grid gap-4 sm:grid-cols-2">
                {contactInfo.map((item) => (
                  <Card key={item.title}>
                    <CardContent className="flex items-start gap-4 pt-6">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                        <item.icon className="h-5 w-5 text-primary" />
                      </div>
                      <div>
                        <h3 className="font-medium">{item.title}</h3>
                        {item.href ? (
                          <a
                            href={item.href}
                            className="mt-1 text-sm text-muted-foreground hover:text-foreground"
                          >
                            {item.value}
                          </a>
                        ) : (
                          <p className="mt-1 text-sm text-muted-foreground">{item.value}</p>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>

              <Card id="map">
                <CardContent className="p-0">
                  <div className="flex aspect-[4/3] w-full items-center justify-center rounded-lg bg-muted">
                    <div className="p-8 text-center">
                      <MapPin className="mx-auto h-12 w-12 text-muted-foreground/50" />
                      <p className="mt-4 text-sm text-muted-foreground">
                        Карта недоступна без API-ключа
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        г. Новосибирск, ул. Примерная, д. 1
                      </p>
                      <Button asChild className="mt-6" variant="outline">
                        <Link
                          href="https://yandex.ru/maps/?text=%D0%B3.%20%D0%9D%D0%BE%D0%B2%D0%BE%D1%81%D0%B8%D0%B1%D0%B8%D1%80%D1%81%D0%BA%2C%20%D1%83%D0%BB.%20%D0%9F%D1%80%D0%B8%D0%BC%D0%B5%D1%80%D0%BD%D0%B0%D1%8F%2C%20%D0%B4.%201"
                          target="_blank"
                          rel="noreferrer"
                        >
                          <ExternalLink className="mr-2 h-4 w-4" />
                          Открыть на Яндекс.Картах
                        </Link>
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card id="requisites">
                <CardHeader>
                  <CardTitle>Реквизиты компании</CardTitle>
                </CardHeader>
                <CardContent>
                  <dl className="space-y-3 text-sm">
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Полное наименование</dt>
                      <dd className="font-medium text-right">ООО ETRO</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">ИНН</dt>
                      <dd className="font-medium">5408023456</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">КПП</dt>
                      <dd className="font-medium">540801001</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">ОГРН</dt>
                      <dd className="font-medium">1205400030450</dd>
                    </div>
                    <div className="flex flex-col gap-1 pt-2 border-t">
                      <dt className="text-muted-foreground">Юридический адрес</dt>
                      <dd className="font-medium">
                        630000, г. Новосибирск, ул. Примерная, д. 1
                      </dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}

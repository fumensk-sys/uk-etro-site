import type { Metadata } from "next"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb } from "@/components/Breadcrumb"
import { siteConfig } from "@/lib/site-config"

export const metadata: Metadata = {
  title: "Политика обработки персональных данных",
  description:
    "Политика обработки персональных данных ООО «УК ЭТРО»: цели, состав данных, права субъектов и контакты оператора.",
}

const sections = [
  {
    title: "1. Общие положения",
    text: `Настоящая политика определяет порядок обработки персональных данных посетителей сайта и пользователей платформы ${siteConfig.shortName}. Оператор персональных данных — ${siteConfig.legalName} (${siteConfig.shortName}, ИНН ${siteConfig.requisites.inn}, ОГРН ${siteConfig.requisites.ogrn}), адрес: ${siteConfig.addressFull}. Политика действует в соответствии с Федеральным законом от 27.07.2006 № 152-ФЗ «О персональных данных».`,
  },
  {
    title: "2. Какие данные мы обрабатываем",
    text: "Фамилия, имя и отчество контактного лица; наименование и ИНН организации; адрес электронной почты; номер телефона; сведения, которые вы указываете в формах обратной связи и заявках на аренду; технические данные о посещении сайта (cookie, IP-адрес).",
  },
  {
    title: "3. Цели обработки",
    text: "Обработка заявок на аренду помещений и обращений через формы сайта; заключение и исполнение договоров аренды; предоставление доступа к личному кабинету; информирование о статусе заявок и документов; выполнение требований законодательства.",
  },
  {
    title: "4. Правовые основания",
    text: "Согласие субъекта персональных данных, выраженное при отправке форм на сайте; заключение и исполнение договора, стороной которого является субъект; требования законодательства Российской Федерации.",
  },
  {
    title: "5. Хранение и защита",
    text: "Данные хранятся на серверах на территории Российской Федерации и не передаются третьим лицам, за исключением случаев, предусмотренных законом. Доступ к данным имеют только сотрудники, которым он необходим для выполнения рабочих обязанностей.",
  },
  {
    title: "6. Ваши права",
    text: `Вы вправе запросить сведения об обработке ваших данных, потребовать их уточнения, блокирования или удаления, а также отозвать согласие на обработку. Для этого направьте запрос на ${siteConfig.email} или письмом по адресу оператора. Мы ответим в течение 30 дней.`,
  },
  {
    title: "7. Изменения политики",
    text: "Актуальная редакция политики всегда опубликована на этой странице. При существенных изменениях мы уведомим зарегистрированных пользователей по электронной почте.",
  },
]

export default function PrivacyPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <Header />

      <main className="flex-1">
        <div className="border-b border-border/70 bg-background-secondary">
          <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
            <Breadcrumb
              className="mb-5"
              items={[{ label: "Главная", href: "/" }, { label: "Политика ПДн" }]}
            />
            <h1 className="font-display text-3xl tracking-tight sm:text-4xl text-balance">
              Политика обработки персональных данных
            </h1>
            <p className="mt-4 text-muted-foreground">
              Редакция от 10 июня 2026 года · {siteConfig.legalName} ({siteConfig.shortName})
            </p>
          </div>
        </div>

        <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="space-y-10">
            {sections.map((section) => (
              <section key={section.title}>
                <h2 className="font-display text-[22px] sm:text-2xl">{section.title}</h2>
                <p className="mt-3 leading-relaxed text-muted-foreground">{section.text}</p>
              </section>
            ))}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  )
}

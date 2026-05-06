import Link from "next/link"
import { Building2, Mail, Phone, MapPin } from "lucide-react"

export function Footer() {
  const currentYear = new Date().getFullYear()

  return (
    <footer className="border-t bg-muted/30">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-4 lg:col-span-2">
            <Link href="/" className="inline-flex items-center gap-2">
              <Building2 className="h-6 w-6 text-primary" />
              <span className="text-xl font-semibold">ETRO</span>
            </Link>
            <p className="max-w-md text-sm text-muted-foreground">
              Современная платформа для управления коммерческой недвижимостью,
              созданная для арендаторов, арендодателей и управляющих компаний.
            </p>
          </div>

          <div className="space-y-4">
            <h3 className="font-semibold">Контакты</h3>
            <div className="space-y-3 text-sm text-muted-foreground">
              <div className="flex items-center gap-2">
                <Phone className="h-4 w-4" />
                <span>+7 (800) 555-01-23</span>
              </div>
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4" />
                <span>info@etro.local</span>
              </div>
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4" />
                <span>Москва, ул. Примерная, 1</span>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="font-semibold">Разделы</h3>
            <nav className="space-y-2 text-sm text-muted-foreground">
              <Link href="/properties" className="block hover:text-foreground">
                Объекты
              </Link>
              <Link href="/about" className="block hover:text-foreground">
                О компании
              </Link>
              <Link href="/contacts" className="block hover:text-foreground">
                Контакты
              </Link>
            </nav>
          </div>
        </div>

        <div className="mt-8 border-t pt-6 text-sm text-muted-foreground">
          &copy; {currentYear} ETRO. Все права защищены.
        </div>
      </div>
    </footer>
  )
}

export const MarketingFooter = Footer

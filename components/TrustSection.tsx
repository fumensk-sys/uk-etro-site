import { Star } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"

const logos = ["Nova Group", "Metro Line", "City Bridge", "Prime Office", "Vector Park"]

const testimonials = [
  {
    name: "Ирина Ковалева",
    role: "Операционный директор, Nova Group",
    quote:
      "ETRO сократил ручную рутину по заявкам и документам. Команда наконец работает в одном окне.",
  },
  {
    name: "Алексей Смирнов",
    role: "Управляющий партнер, Prime Office",
    quote:
      "Понятный контроль объектов, статусов и договоров. Для управляющей компании это ощутимый операционный выигрыш.",
  },
]

function LogoMark({ name }: { name: string }) {
  return (
    <div className="flex h-16 items-center justify-center rounded-xl border bg-background px-4 shadow-sm">
      <svg viewBox="0 0 120 40" className="h-8 w-auto text-muted-foreground" aria-hidden="true">
        <rect x="4" y="7" width="18" height="26" rx="4" fill="currentColor" opacity="0.2" />
        <rect x="28" y="12" width="16" height="16" rx="4" fill="currentColor" opacity="0.35" />
        <rect x="50" y="9" width="14" height="22" rx="4" fill="currentColor" opacity="0.15" />
        <rect x="70" y="6" width="12" height="28" rx="4" fill="currentColor" opacity="0.3" />
        <rect x="88" y="10" width="24" height="20" rx="999" fill="currentColor" opacity="0.18" />
      </svg>
      <span className="sr-only">{name}</span>
    </div>
  )
}

export function TrustSection() {
  return (
    <section className="border-y bg-muted/20 py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-semibold uppercase tracking-[0.22em] text-muted-foreground">
            Нам доверяют
          </p>
          <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
            Компании, для которых важны скорость и прозрачность
          </h2>
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {logos.map((logo) => (
            <LogoMark key={logo} name={logo} />
          ))}
        </div>

        <div className="mt-12 grid gap-6 lg:grid-cols-2">
          {testimonials.map((testimonial) => (
            <Card key={testimonial.name} className="border-border/70 shadow-sm">
              <CardContent className="p-6">
                <div className="flex items-center gap-1 text-amber-500">
                  {Array.from({ length: 5 }).map((_, index) => (
                    <Star key={index} className="h-4 w-4 fill-current" />
                  ))}
                </div>
                <p className="mt-4 text-base leading-relaxed text-foreground">
                  {testimonial.quote}
                </p>
                <div className="mt-6 flex items-center gap-4">
                  <div className="h-12 w-12 rounded-full bg-gradient-to-br from-primary/20 to-primary/5" />
                  <div>
                    <p className="font-semibold">{testimonial.name}</p>
                    <p className="text-sm text-muted-foreground">{testimonial.role}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </section>
  )
}

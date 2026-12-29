import type { Metadata, Viewport } from "next"
import { Onest, Prata } from "next/font/google"
import { siteConfig } from "@/lib/site-config"
import { getCapability } from "@/lib/capabilities"
import { PublicFeaturesProvider } from "@/components/marketing/public-features"
import { RussianApiErrors } from "@/components/system/russian-api-errors"
import { Toaster } from "@/components/ui/sonner"
import "./globals.css"

export const dynamic = "force-dynamic"

const onest = Onest({
  subsets: ["cyrillic", "latin"],
  variable: "--font-onest",
  display: "swap",
})

const prata = Prata({
  weight: "400",
  subsets: ["cyrillic", "latin"],
  variable: "--font-prata",
  display: "swap",
})

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: {
    default: "ООО «УК ЭТРО» — аренда коммерческой недвижимости в Новосибирске",
    template: "%s — ООО «УК ЭТРО»",
  },
  description:
    "ООО «УК ЭТРО» сдаёт и обслуживает офисные, торговые и складские помещения в Новосибирске.",
  openGraph: {
    type: "website",
    locale: "ru_RU",
    url: siteConfig.url,
    siteName: "ООО «УК ЭТРО»",
    title: "ООО «УК ЭТРО» — аренда коммерческой недвижимости в Новосибирске",
    description:
      "Аренда офисов, торговых и складских помещений. Свяжитесь с нами по телефону или через форму обратной связи.",
    images: [{ url: "/properties/real/hq-2.webp", width: 1200, height: 900, alt: "ООО «УК ЭТРО» — Планетная, 30" }],
  },
  icons: {
    icon: [
      {
        url: "/icon-light-32x32.png",
        media: "(prefers-color-scheme: light)",
      },
      {
        url: "/icon-dark-32x32.png",
        media: "(prefers-color-scheme: dark)",
      },
      {
        url: "/icon.svg",
        type: "image/svg+xml",
      },
    ],
    apple: "/apple-icon.png",
  },
}

// viewportFit: "cover" включает env(safe-area-inset-*) на iPhone: в PWA контент не уезжает под Dynamic Island
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f7f5ef",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="ru" className={`${onest.variable} ${prata.variable}`}>
      <body className="font-sans antialiased">
        <RussianApiErrors />
        <PublicFeaturesProvider value={{ services: getCapability("services").enabled }}>{children}</PublicFeaturesProvider>
        <Toaster />
      </body>
    </html>
  )
}

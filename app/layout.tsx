import type { Metadata } from "next"
import { Onest, Prata } from "next/font/google"
import { siteConfig } from "@/lib/site-config"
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
    default: "УК ETRO — аренда и управление коммерческой недвижимостью",
    template: "%s — УК ETRO",
  },
  description:
    "Управляющая компания ETRO: аренда офисов, торговых и складских помещений в Новосибирске. Личные кабинеты арендатора и арендодателя, заявки и документооборот онлайн.",
  openGraph: {
    type: "website",
    locale: "ru_RU",
    url: siteConfig.url,
    siteName: "УК ETRO",
    title: "УК ETRO — аренда и управление коммерческой недвижимостью",
    description:
      "Аренда офисов, торговых и складских помещений. Заявки, договоры и обслуживание — в одном окне.",
    images: [{ url: "/properties/real/hq-2.webp", width: 1200, height: 900, alt: "УК ЭТРО — Планетная, 30" }],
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

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="ru" className={`${onest.variable} ${prata.variable}`}>
      <body className="font-sans antialiased">{children}</body>
    </html>
  )
}

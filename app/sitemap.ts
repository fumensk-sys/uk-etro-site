import type { MetadataRoute } from "next"
import { siteConfig } from "@/lib/site-config"
import { listCatalogPremiseIds } from "@/lib/catalog"

export const dynamic = "force-dynamic"

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const lastModified = new Date()

  const staticPages: MetadataRoute.Sitemap = [
    { url: siteConfig.url, lastModified, changeFrequency: "weekly", priority: 1 },
    { url: `${siteConfig.url}/properties`, lastModified, changeFrequency: "daily", priority: 0.9 },
    { url: `${siteConfig.url}/about`, lastModified, changeFrequency: "monthly", priority: 0.6 },
    { url: `${siteConfig.url}/contacts`, lastModified, changeFrequency: "monthly", priority: 0.7 },
    { url: `${siteConfig.url}/privacy`, lastModified, changeFrequency: "yearly", priority: 0.2 },
  ]

  // Только публичная выдача: архивные, запрещённые и скрытые помещения (ТЗ 3.7) не попадают.
  const premiseIds = await listCatalogPremiseIds()

  const propertyPages: MetadataRoute.Sitemap = premiseIds.map((id) => ({
    url: `${siteConfig.url}/properties/${id}`,
    lastModified,
    changeFrequency: "weekly",
    priority: 0.8,
  }))

  return [...staticPages, ...propertyPages]
}

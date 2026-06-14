import type { MetadataRoute } from "next"
import { siteConfig } from "@/lib/site-config"

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/admin",
        "/dashboard",
        "/landlord",
        "/api/",
        "/login",
        "/register",
        "/forgot-password",
        "/overview-export",
      ],
    },
    sitemap: `${siteConfig.url}/sitemap.xml`,
  }
}

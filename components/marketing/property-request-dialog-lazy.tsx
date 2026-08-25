"use client"

import dynamic from "next/dynamic"

export const PropertyRequestDialog = dynamic(
  () => import("@/components/marketing/property-request-dialog").then((mod) => mod.PropertyRequestDialog),
  { ssr: false, loading: () => <div className="h-12 animate-pulse rounded-md bg-muted" /> },
)

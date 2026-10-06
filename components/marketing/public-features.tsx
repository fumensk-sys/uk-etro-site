"use client"

import { createContext, useContext, type ReactNode } from "react"

/**
 * Флаги публичных разделов для шапки и подвала сайта. Значения читает корневой
 * макет на сервере при каждом запросе; шапка и подвал бывают внутри клиентских
 * страниц, поэтому получают их через контекст, а не из process.env.
 */
export type PublicFeatures = { services: boolean }

const PublicFeaturesContext = createContext<PublicFeatures>({ services: false })

export function PublicFeaturesProvider({ value, children }: { value: PublicFeatures; children: ReactNode }) {
  return <PublicFeaturesContext.Provider value={value}>{children}</PublicFeaturesContext.Provider>
}

export function usePublicFeatures(): PublicFeatures {
  return useContext(PublicFeaturesContext)
}

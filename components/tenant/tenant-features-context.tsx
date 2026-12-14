"use client"

import { createContext, useContext, type ReactNode } from "react"

export type TenantFeatures = {
  edoSbis: boolean
}

const TenantFeaturesContext = createContext<TenantFeatures>({ edoSbis: false })

export function TenantFeaturesProvider({
  value,
  children,
}: {
  value: TenantFeatures
  children: ReactNode
}) {
  return <TenantFeaturesContext.Provider value={value}>{children}</TenantFeaturesContext.Provider>
}

export function useTenantFeatures(): TenantFeatures {
  return useContext(TenantFeaturesContext)
}

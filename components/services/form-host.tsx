"use client"

import { useEffect, useState } from "react"
import { InquiryForm } from "@/components/services/inquiry-form"
import type { ServiceChoice } from "@/lib/services/public"
import { CHOOSE_SERVICE_EVENT, type ChooseServiceDetail } from "./events"

interface FormHostProps {
  scope: "TERRITORY" | "EXTERNAL"
  choices: { offers: ServiceChoice[]; categories: ServiceChoice[] }
  idPrefix: string
}

/** Держит форму обращения и подставляет в неё услугу, выбранную кнопкой «Заказать эту услугу». */
export function FormHost({ scope, choices, idPrefix }: FormHostProps) {
  const [choice, setChoice] = useState({ value: "", version: 0 })

  useEffect(() => {
    function onChoose(event: Event) {
      const detail = (event as CustomEvent<ChooseServiceDetail>).detail
      if (!detail || typeof detail.value !== "string") return
      setChoice((current) => ({ value: detail.value, version: current.version + 1 }))
    }
    window.addEventListener(CHOOSE_SERVICE_EVENT, onChoose)
    return () => window.removeEventListener(CHOOSE_SERVICE_EVENT, onChoose)
  }, [])

  return (
    <div className="[&_[data-slot=checkbox]]:size-6 [&_input:not([type=checkbox])]:h-11 [&_select]:h-11">
      <InquiryForm
        key={choice.version}
        scope={scope}
        choices={choices}
        defaultChoice={choice.value}
        idPrefix={idPrefix}
      />
    </div>
  )
}

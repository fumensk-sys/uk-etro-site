import { FeaturePlaceholder } from "@/components/stage1/feature-placeholder"

export const metadata = {
  robots: { index: false, follow: false },
}

export default function DisabledStage1Page() {
  return (
    <FeaturePlaceholder
      title="Шаблоны"
      description="Раздел следующего этапа. Шаблоны заявок недоступны."
    />
  )
}

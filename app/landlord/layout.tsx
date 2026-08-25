import { FeaturePlaceholder } from "@/components/stage1/feature-placeholder"

export const metadata = {
  robots: { index: false, follow: false },
}

export default function LandlordLayout({
  children: _children,
}: {
  children: React.ReactNode
}) {
  return (
    <FeaturePlaceholder
      title="Кабинет арендодателя"
      description="Роль зарезервирована для следующего этапа."
    />
  )
}

import { notFound } from "next/navigation"
import { MailWorkspace } from "@/components/mail/mail-workspace"
import { SectionHero } from "@/components/mail/section-hero"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { canReadMail } from "@/lib/mail/read/service"

export const dynamic = "force-dynamic"

/** Очередь ручного разбора переписки (ТЗ 3.6.4, сценарии 8–9): неоднозначные и несопоставленные письма. */
export default async function MailQueuePage({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  if (!getCapability("mail").enabled) notFound()
  const user = await getCurrentUserFromCookies()
  if (!user || !canReadMail(user.role)) notFound()
  const { message } = await searchParams

  return (
    <div className="space-y-6">
      <SectionHero
        eyebrow="Переписка"
        title="Разбор почты"
        description="Письма, которые система не смогла уверенно сопоставить. Свяжите письмо с контрагентом, сотрудником, подразделением УК или заявкой — либо отклоните."
      />
      <MailWorkspace
        scope={{ kind: "queue" }}
        initialMessageId={typeof message === "string" ? message : null}
        canDelete={user.role === "ADMIN"}
        canCreateTenantAccount={user.role === "ADMIN"}
      />
    </div>
  )
}

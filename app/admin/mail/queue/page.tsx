import Link from "next/link"
import { notFound } from "next/navigation"
import { Settings2 } from "lucide-react"
import { MailWorkspace } from "@/components/mail/mail-workspace"
import { SectionHero } from "@/components/mail/section-hero"
import { Button } from "@/components/ui/button"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { readMailboxTags } from "@/lib/mail/mailbox-tags-settings"
import { canReadMail } from "@/lib/mail/read/service"
import { prisma } from "@/lib/prisma"

export const dynamic = "force-dynamic"

/** Очередь ручного разбора переписки (ТЗ 3.6.4, сценарии 8–9): неоднозначные и несопоставленные письма. */
export default async function MailQueuePage({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  if (!getCapability("mail").enabled) notFound()
  const user = await getCurrentUserFromCookies()
  if (!user || !canReadMail(user.role)) notFound()
  const [{ message }, mailboxTags] = await Promise.all([searchParams, readMailboxTags(prisma)])
  const isAdmin = user.role === "ADMIN"
  const settingsEnabled = isAdmin && getCapability("notifications").enabled

  return (
    <div className="space-y-6">
      <SectionHero
        eyebrow="Переписка"
        title="Разбор почты"
        className="py-4 sm:py-6"
        description={
          <span className="hidden lg:inline">
            Письма, которые система не смогла уверенно сопоставить. Свяжите письмо с контрагентом, сотрудником, подразделением УК или заявкой — либо отклоните.
          </span>
        }
        actions={
          settingsEnabled ? (
            <Button
              asChild
              variant="outline"
              className="min-h-11 border-primary-foreground/30 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
              data-testid="mail-configure-tags-link"
            >
              <Link href="/admin/settings#group-mailboxes">
                <Settings2 aria-hidden="true" />
                Настроить теги ящиков
              </Link>
            </Button>
          ) : undefined
        }
      />
      <MailWorkspace
        scope={{ kind: "queue" }}
        initialMessageId={typeof message === "string" ? message : null}
        initialMailboxTags={mailboxTags}
        canDelete={isAdmin}
        canCreateTenantAccount={isAdmin}
      />
    </div>
  )
}

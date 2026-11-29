-- CreateTable
CREATE TABLE "MailTenantPublication" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "counterpartyId" TEXT NOT NULL,
    "requestId" TEXT,
    "includeBody" BOOLEAN NOT NULL DEFAULT false,
    "excerpt" TEXT,
    "comment" TEXT,
    "attachmentIds" TEXT[],
    "publishedById" TEXT,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "MailTenantPublication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MailTenantPublication_messageId_idx" ON "MailTenantPublication"("messageId");

-- CreateIndex
CREATE INDEX "MailTenantPublication_counterpartyId_revokedAt_idx" ON "MailTenantPublication"("counterpartyId", "revokedAt");

-- AddForeignKey
ALTER TABLE "MailTenantPublication" ADD CONSTRAINT "MailTenantPublication_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "MailMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailTenantPublication" ADD CONSTRAINT "MailTenantPublication_counterpartyId_fkey" FOREIGN KEY ("counterpartyId") REFERENCES "Counterparty"("id") ON DELETE CASCADE ON UPDATE CASCADE;

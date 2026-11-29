-- CreateEnum
CREATE TYPE "MailTriageStatus" AS ENUM ('PENDING', 'MATCHED', 'AMBIGUOUS', 'UNMATCHED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "MailLinkMethod" AS ENUM ('AUTO', 'MANUAL');

-- AlterTable
ALTER TABLE "MailMessage" ADD COLUMN     "triageStatus" "MailTriageStatus" NOT NULL DEFAULT 'PENDING';

-- CreateTable
CREATE TABLE "MailLink" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "counterpartyId" TEXT,
    "requestId" TEXT,
    "method" "MailLinkMethod" NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MailLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MailLink_counterpartyId_idx" ON "MailLink"("counterpartyId");

-- CreateIndex
CREATE INDEX "MailLink_requestId_idx" ON "MailLink"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "MailLink_messageId_counterpartyId_key" ON "MailLink"("messageId", "counterpartyId");

-- CreateIndex
CREATE UNIQUE INDEX "MailLink_messageId_requestId_key" ON "MailLink"("messageId", "requestId");

-- CreateIndex
CREATE INDEX "MailMessage_triageStatus_idx" ON "MailMessage"("triageStatus");

-- AddForeignKey
ALTER TABLE "MailLink" ADD CONSTRAINT "MailLink_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "MailMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailLink" ADD CONSTRAINT "MailLink_counterpartyId_fkey" FOREIGN KEY ("counterpartyId") REFERENCES "Counterparty"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailLink" ADD CONSTRAINT "MailLink_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailLink" ADD CONSTRAINT "MailLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

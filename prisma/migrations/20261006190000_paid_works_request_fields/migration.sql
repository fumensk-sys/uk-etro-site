-- CreateEnum
CREATE TYPE "PaidWorkStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'AWAITING_PAYMENT', 'APPROVED_PAID', 'APPROVED_BEFORE_PAYMENT', 'DECLINED');

-- CreateEnum
CREATE TYPE "PaidWorkEventType" AS ENUM ('REQUIRED', 'TERMS_SET', 'APPROVED', 'PAYMENT_RECORDED', 'PERMITTED_BEFORE_PAYMENT', 'DECLINED', 'DOCUMENT_ADDED', 'COMMENT');

-- CreateEnum
CREATE TYPE "PaidWorkDocumentKind" AS ENUM ('PROPOSAL', 'CONTRACT', 'INVOICE', 'PAYMENT', 'OTHER');

-- AlterTable
ALTER TABLE "Request" ADD COLUMN     "externalAddress" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "externalAddressNote" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "inquiryId" TEXT,
ADD COLUMN     "paidWorkStatus" "PaidWorkStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
ALTER COLUMN "premiseId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "PaidWorkApproval" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "basis" TEXT NOT NULL DEFAULT '',
    "conditions" TEXT NOT NULL DEFAULT '',
    "amount" DECIMAL(12,2),
    "paidAmount" DECIMAL(12,2),
    "paidAt" TIMESTAMP(3),
    "permitReason" TEXT,
    "declineReason" TEXT,
    "requiredById" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaidWorkApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaidWorkEvent" (
    "id" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "type" "PaidWorkEventType" NOT NULL,
    "actorId" TEXT,
    "fromStatus" "PaidWorkStatus",
    "toStatus" "PaidWorkStatus",
    "comment" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaidWorkEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaidWorkDocument" (
    "id" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "kind" "PaidWorkDocumentKind" NOT NULL,
    "fileId" TEXT NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaidWorkDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaidWorkApproval_requestId_key" ON "PaidWorkApproval"("requestId");

-- CreateIndex
CREATE INDEX "PaidWorkEvent_approvalId_createdAt_idx" ON "PaidWorkEvent"("approvalId", "createdAt");

-- CreateIndex
CREATE INDEX "PaidWorkDocument_approvalId_idx" ON "PaidWorkDocument"("approvalId");

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaidWorkApproval" ADD CONSTRAINT "PaidWorkApproval_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaidWorkApproval" ADD CONSTRAINT "PaidWorkApproval_requiredById_fkey" FOREIGN KEY ("requiredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaidWorkApproval" ADD CONSTRAINT "PaidWorkApproval_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaidWorkEvent" ADD CONSTRAINT "PaidWorkEvent_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "PaidWorkApproval"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaidWorkEvent" ADD CONSTRAINT "PaidWorkEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaidWorkDocument" ADD CONSTRAINT "PaidWorkDocument_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "PaidWorkApproval"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Связь заявки с обращением: лиды Этапа 1, переведённые в задачу (Lead.requestId)
UPDATE "Request" AS r SET "inquiryId" = l."id"
FROM "Lead" AS l
WHERE l."requestId" = r."id" AND r."inquiryId" IS NULL;

-- Заявка без помещения допустима только с адресом объекта заказчика (ТЗ 3.4.4)
ALTER TABLE "Request" ADD CONSTRAINT "Request_premise_or_external_address_check"
  CHECK ("premiseId" IS NOT NULL OR btrim("externalAddress") <> '');

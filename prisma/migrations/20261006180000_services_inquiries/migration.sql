-- CreateEnum
CREATE TYPE "LeadSource" AS ENUM ('LEASE', 'SERVICE', 'CONTACT', 'EMAIL', 'PHONE');

-- CreateEnum
CREATE TYPE "LeadEventType" AS ENUM ('CREATED', 'ROUTED', 'STATUS_CHANGED', 'ASSIGNED', 'COMMENT', 'ATTACHMENT_ADDED', 'CONFIRMATION', 'LINKED');

-- CreateEnum
CREATE TYPE "ServiceCategory" AS ENUM ('CLEANING', 'SECURITY', 'INTERNET', 'ENGINEERING', 'OTHER');

-- CreateEnum
CREATE TYPE "ServiceScope" AS ENUM ('TERRITORY', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "ServicePriceKind" AS ENUM ('FIXED', 'FROM', 'ON_REQUEST');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LeadStatus" ADD VALUE 'IN_PROGRESS';
ALTER TYPE "LeadStatus" ADD VALUE 'PROPOSAL';
ALTER TYPE "LeadStatus" ADD VALUE 'AGREED';
ALTER TYPE "LeadStatus" ADD VALUE 'CLOSED';

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "assigneeId" TEXT,
ADD COLUMN     "category" "ServiceCategory",
ADD COLUMN     "closeReason" TEXT,
ADD COLUMN     "consentAt" TIMESTAMP(3),
ADD COLUMN     "consentVersion" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "counterpartyId" TEXT,
ADD COLUMN     "departmentId" TEXT,
ADD COLUMN     "number" SERIAL NOT NULL,
ADD COLUMN     "objectAddress" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "organization" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "routingRuleId" TEXT,
ADD COLUMN     "scope" "ServiceScope",
ADD COLUMN     "serviceOfferId" TEXT,
ADD COLUMN     "serviceTitle" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "source" "LeadSource" NOT NULL DEFAULT 'LEASE',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Номера существующих обращений — по порядку поступления, дальше продолжает последовательность
UPDATE "Lead" AS l SET "number" = numbered.rn
FROM (SELECT "id", row_number() OVER (ORDER BY "createdAt", "id") AS rn FROM "Lead") AS numbered
WHERE l."id" = numbered."id";
SELECT setval(pg_get_serial_sequence('"Lead"', 'number'), COALESCE((SELECT MAX("number") FROM "Lead"), 0) + 1, false);

-- Лиды, импортированные из журнала формы контактов (scripts/import-feedback-leads.mjs)
UPDATE "Lead" SET "source" = 'CONTACT' WHERE "importKey" IS NOT NULL;

-- CreateTable
CREATE TABLE "ServiceOffer" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "category" "ServiceCategory" NOT NULL,
    "scope" "ServiceScope" NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "territory" TEXT NOT NULL DEFAULT '',
    "conditions" TEXT NOT NULL DEFAULT '',
    "priceKind" "ServicePriceKind" NOT NULL DEFAULT 'ON_REQUEST',
    "priceAmount" DECIMAL(12,2),
    "priceUnit" TEXT NOT NULL DEFAULT '',
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadEvent" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "type" "LeadEventType" NOT NULL,
    "actorId" TEXT,
    "fromStatus" "LeadStatus",
    "toStatus" "LeadStatus",
    "comment" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoutingRule" (
    "id" TEXT NOT NULL,
    "source" "LeadSource",
    "serviceOfferId" TEXT,
    "category" "ServiceCategory",
    "scope" "ServiceScope",
    "departmentId" TEXT,
    "assigneeId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RoutingRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceOffer_slug_key" ON "ServiceOffer"("slug");

-- CreateIndex
CREATE INDEX "ServiceOffer_scope_isActive_sortOrder_idx" ON "ServiceOffer"("scope", "isActive", "sortOrder");

-- CreateIndex
CREATE INDEX "LeadEvent_leadId_createdAt_idx" ON "LeadEvent"("leadId", "createdAt");

-- CreateIndex
CREATE INDEX "RoutingRule_isActive_idx" ON "RoutingRule"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_number_key" ON "Lead"("number");

-- CreateIndex
CREATE INDEX "Lead_status_createdAt_idx" ON "Lead"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Lead_departmentId_status_idx" ON "Lead"("departmentId", "status");

-- CreateIndex
CREATE INDEX "Lead_assigneeId_status_idx" ON "Lead"("assigneeId", "status");

-- CreateIndex
CREATE INDEX "Lead_serviceOfferId_idx" ON "Lead"("serviceOfferId");

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_serviceOfferId_fkey" FOREIGN KEY ("serviceOfferId") REFERENCES "ServiceOffer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_counterpartyId_fkey" FOREIGN KEY ("counterpartyId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_routingRuleId_fkey" FOREIGN KEY ("routingRuleId") REFERENCES "RoutingRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadEvent" ADD CONSTRAINT "LeadEvent_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadEvent" ADD CONSTRAINT "LeadEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoutingRule" ADD CONSTRAINT "RoutingRule_serviceOfferId_fkey" FOREIGN KEY ("serviceOfferId") REFERENCES "ServiceOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoutingRule" ADD CONSTRAINT "RoutingRule_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoutingRule" ADD CONSTRAINT "RoutingRule_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


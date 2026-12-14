-- CreateEnum
CREATE TYPE "EdoDirection" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "EdoDocumentType" AS ENUM ('UPD', 'ACT', 'INVOICE', 'CONTRACT', 'CORRECTION', 'OTHER');

-- CreateEnum
CREATE TYPE "EdoDocumentStatus" AS ENUM ('DRAFT', 'SENT', 'DELIVERED', 'SIGNED', 'REJECTED', 'CLARIFICATION', 'CANCELLED', 'ERROR');

-- CreateEnum
CREATE TYPE "EdoSyncStatus" AS ENUM ('IDLE', 'RUNNING', 'OK', 'ERROR');

-- CreateTable
CREATE TABLE "EdoDocument" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'SBIS',
    "externalId" TEXT NOT NULL,
    "direction" "EdoDirection" NOT NULL,
    "docType" "EdoDocumentType" NOT NULL DEFAULT 'OTHER',
    "rawDocType" TEXT NOT NULL DEFAULT '',
    "docNumber" TEXT NOT NULL DEFAULT '',
    "docDate" DATE,
    "totalAmount" DECIMAL(14,2),
    "currency" TEXT NOT NULL DEFAULT 'RUB',
    "status" "EdoDocumentStatus" NOT NULL DEFAULT 'DRAFT',
    "rawStatus" TEXT NOT NULL DEFAULT '',
    "counterpartyInn" TEXT NOT NULL DEFAULT '',
    "counterpartyKpp" TEXT NOT NULL DEFAULT '',
    "counterpartyName" TEXT NOT NULL DEFAULT '',
    "counterpartyId" TEXT,
    "leaseContractId" TEXT,
    "chargeRunId" TEXT,
    "sbisUrl" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EdoDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EdoAttachment" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL DEFAULT 'application/octet-stream',
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "isPrintForm" BOOLEAN NOT NULL DEFAULT false,
    "storageKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EdoAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EdoSyncState" (
    "provider" TEXT NOT NULL,
    "lastEventId" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "lastStatus" "EdoSyncStatus" NOT NULL DEFAULT 'IDLE',
    "lastError" TEXT,
    "syncedCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EdoSyncState_pkey" PRIMARY KEY ("provider")
);

-- CreateIndex
CREATE INDEX "EdoDocument_counterpartyId_idx" ON "EdoDocument"("counterpartyId");

-- CreateIndex
CREATE INDEX "EdoDocument_counterpartyInn_idx" ON "EdoDocument"("counterpartyInn");

-- CreateIndex
CREATE INDEX "EdoDocument_status_idx" ON "EdoDocument"("status");

-- CreateIndex
CREATE INDEX "EdoDocument_docDate_idx" ON "EdoDocument"("docDate");

-- CreateIndex
CREATE UNIQUE INDEX "EdoDocument_provider_externalId_key" ON "EdoDocument"("provider", "externalId");

-- CreateIndex
CREATE INDEX "EdoAttachment_documentId_idx" ON "EdoAttachment"("documentId");

-- CreateIndex
CREATE INDEX "EdoAttachment_sha256_idx" ON "EdoAttachment"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "EdoAttachment_documentId_externalId_key" ON "EdoAttachment"("documentId", "externalId");

-- AddForeignKey
ALTER TABLE "EdoDocument" ADD CONSTRAINT "EdoDocument_counterpartyId_fkey" FOREIGN KEY ("counterpartyId") REFERENCES "Counterparty"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EdoDocument" ADD CONSTRAINT "EdoDocument_leaseContractId_fkey" FOREIGN KEY ("leaseContractId") REFERENCES "LeaseContract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EdoDocument" ADD CONSTRAINT "EdoDocument_chargeRunId_fkey" FOREIGN KEY ("chargeRunId") REFERENCES "ChargeRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EdoAttachment" ADD CONSTRAINT "EdoAttachment_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "EdoDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

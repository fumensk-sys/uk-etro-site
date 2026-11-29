-- CreateEnum
CREATE TYPE "ExternalSystem" AS ENUM ('PORTAL', 'ONE_C_BUH', 'ONE_C_DOC', 'EXCHANGE', 'SBIS');

-- CreateEnum
CREATE TYPE "SigningStatus" AS ENUM ('NONE', 'DRAFT', 'SENT', 'SIGNED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CounterpartyKind" AS ENUM ('LEGAL', 'IP', 'PERSON');

-- CreateTable
CREATE TABLE "Counterparty" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fullName" TEXT NOT NULL DEFAULT '',
    "kind" "CounterpartyKind",
    "inn" TEXT,
    "kpp" TEXT,
    "ogrn" TEXT,
    "legalAddress" TEXT NOT NULL DEFAULT '',
    "postalAddress" TEXT NOT NULL DEFAULT '',
    "phones" TEXT[],
    "emails" TEXT[],
    "comment" TEXT NOT NULL DEFAULT '',
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "externalSystem" "ExternalSystem" NOT NULL DEFAULT 'PORTAL',
    "externalId" TEXT,
    "sourceHash" TEXT,
    "portalUserId" TEXT,
    "edoProvider" TEXT,
    "edoId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Counterparty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CounterpartyContact" (
    "id" TEXT NOT NULL,
    "counterpartyId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "position" TEXT NOT NULL DEFAULT '',
    "phones" TEXT[],
    "emails" TEXT[],
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "externalSystem" "ExternalSystem" NOT NULL DEFAULT 'PORTAL',
    "externalId" TEXT,
    "sourceHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CounterpartyContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaseContract" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "counterpartyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL DEFAULT '',
    "startDate" DATE,
    "endDate" DATE,
    "terminationDate" DATE,
    "status" "ContractStatus" NOT NULL,
    "monthlyAmount" DECIMAL(14,2),
    "currency" TEXT NOT NULL DEFAULT 'RUB',
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "externalSystem" "ExternalSystem" NOT NULL DEFAULT 'PORTAL',
    "externalId" TEXT,
    "sourceHash" TEXT,
    "portalContractId" TEXT,
    "edoProvider" TEXT,
    "edoDocumentId" TEXT,
    "signingStatus" "SigningStatus" NOT NULL DEFAULT 'NONE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaseContract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaseContractPremise" (
    "id" TEXT NOT NULL,
    "leaseContractId" TEXT NOT NULL,
    "premiseId" TEXT NOT NULL,
    "area" DOUBLE PRECISION,
    "monthlyRate" DECIMAL(14,2),
    "startDate" DATE,
    "endDate" DATE,

    CONSTRAINT "LeaseContractPremise_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaseAmendment" (
    "id" TEXT NOT NULL,
    "leaseContractId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "startDate" DATE,
    "newEndDate" DATE,
    "newMonthlyAmount" DECIMAL(14,2),
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "externalSystem" "ExternalSystem" NOT NULL DEFAULT 'PORTAL',
    "externalId" TEXT,
    "sourceHash" TEXT,
    "edoProvider" TEXT,
    "edoDocumentId" TEXT,
    "signingStatus" "SigningStatus" NOT NULL DEFAULT 'NONE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaseAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalDocument" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "number" TEXT NOT NULL DEFAULT '',
    "date" DATE,
    "title" TEXT NOT NULL DEFAULT '',
    "fileId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "leaseContractId" TEXT,
    "amendmentId" TEXT,
    "counterpartyId" TEXT,
    "externalSystem" "ExternalSystem" NOT NULL DEFAULT 'PORTAL',
    "externalId" TEXT,
    "edoProvider" TEXT,
    "edoDocumentId" TEXT,
    "signingStatus" "SigningStatus" NOT NULL DEFAULT 'NONE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRun" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "actorLabel" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "ImportRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportEntityMap" (
    "id" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "sourceCode" TEXT NOT NULL,
    "externalKey" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportEntityMap_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Counterparty_inn_idx" ON "Counterparty"("inn");

-- CreateIndex
CREATE INDEX "Counterparty_portalUserId_idx" ON "Counterparty"("portalUserId");

-- CreateIndex
CREATE UNIQUE INDEX "Counterparty_externalSystem_externalId_key" ON "Counterparty"("externalSystem", "externalId");

-- CreateIndex
CREATE INDEX "CounterpartyContact_counterpartyId_idx" ON "CounterpartyContact"("counterpartyId");

-- CreateIndex
CREATE UNIQUE INDEX "CounterpartyContact_externalSystem_externalId_key" ON "CounterpartyContact"("externalSystem", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "LeaseContract_portalContractId_key" ON "LeaseContract"("portalContractId");

-- CreateIndex
CREATE INDEX "LeaseContract_counterpartyId_idx" ON "LeaseContract"("counterpartyId");

-- CreateIndex
CREATE INDEX "LeaseContract_status_endDate_idx" ON "LeaseContract"("status", "endDate");

-- CreateIndex
CREATE UNIQUE INDEX "LeaseContract_externalSystem_externalId_key" ON "LeaseContract"("externalSystem", "externalId");

-- CreateIndex
CREATE INDEX "LeaseContractPremise_premiseId_idx" ON "LeaseContractPremise"("premiseId");

-- CreateIndex
CREATE UNIQUE INDEX "LeaseContractPremise_leaseContractId_premiseId_key" ON "LeaseContractPremise"("leaseContractId", "premiseId");

-- CreateIndex
CREATE INDEX "LeaseAmendment_leaseContractId_idx" ON "LeaseAmendment"("leaseContractId");

-- CreateIndex
CREATE UNIQUE INDEX "LeaseAmendment_externalSystem_externalId_key" ON "LeaseAmendment"("externalSystem", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalDocument_fileId_key" ON "ExternalDocument"("fileId");

-- CreateIndex
CREATE INDEX "ExternalDocument_leaseContractId_idx" ON "ExternalDocument"("leaseContractId");

-- CreateIndex
CREATE INDEX "ExternalDocument_sha256_idx" ON "ExternalDocument"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalDocument_externalSystem_externalId_key" ON "ExternalDocument"("externalSystem", "externalId");

-- CreateIndex
CREATE INDEX "ImportEntityMap_entity_targetId_idx" ON "ImportEntityMap"("entity", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "ImportEntityMap_entity_sourceCode_externalKey_key" ON "ImportEntityMap"("entity", "sourceCode", "externalKey");

-- AddForeignKey
ALTER TABLE "Counterparty" ADD CONSTRAINT "Counterparty_portalUserId_fkey" FOREIGN KEY ("portalUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CounterpartyContact" ADD CONSTRAINT "CounterpartyContact_counterpartyId_fkey" FOREIGN KEY ("counterpartyId") REFERENCES "Counterparty"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaseContract" ADD CONSTRAINT "LeaseContract_counterpartyId_fkey" FOREIGN KEY ("counterpartyId") REFERENCES "Counterparty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaseContract" ADD CONSTRAINT "LeaseContract_portalContractId_fkey" FOREIGN KEY ("portalContractId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaseContractPremise" ADD CONSTRAINT "LeaseContractPremise_leaseContractId_fkey" FOREIGN KEY ("leaseContractId") REFERENCES "LeaseContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaseContractPremise" ADD CONSTRAINT "LeaseContractPremise_premiseId_fkey" FOREIGN KEY ("premiseId") REFERENCES "Premise"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaseAmendment" ADD CONSTRAINT "LeaseAmendment_leaseContractId_fkey" FOREIGN KEY ("leaseContractId") REFERENCES "LeaseContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalDocument" ADD CONSTRAINT "ExternalDocument_leaseContractId_fkey" FOREIGN KEY ("leaseContractId") REFERENCES "LeaseContract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalDocument" ADD CONSTRAINT "ExternalDocument_amendmentId_fkey" FOREIGN KEY ("amendmentId") REFERENCES "LeaseAmendment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalDocument" ADD CONSTRAINT "ExternalDocument_counterpartyId_fkey" FOREIGN KEY ("counterpartyId") REFERENCES "Counterparty"("id") ON DELETE SET NULL ON UPDATE CASCADE;

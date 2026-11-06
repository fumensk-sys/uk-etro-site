-- CreateEnum
CREATE TYPE "ChargeRunStatus" AS ENUM ('DRAFT', 'CONFIRMED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ChargeLineStatus" AS ENUM ('OK', 'ISSUE', 'UNASSIGNED');

-- CreateTable
CREATE TABLE "ChargeRun" (
    "id" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "ChargeRunStatus" NOT NULL DEFAULT 'DRAFT',
    "rules" JSONB NOT NULL,
    "totalAmount" DECIMAL(14,2) NOT NULL,
    "linesCount" INTEGER NOT NULL,
    "issuesCount" INTEGER NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "ChargeRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChargeLine" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "meterId" TEXT NOT NULL,
    "premiseId" TEXT,
    "status" "ChargeLineStatus" NOT NULL,
    "sharePercent" DECIMAL(7,4),
    "consumption" DECIMAL(18,6),
    "amount" DECIMAL(14,2),
    "unit" TEXT NOT NULL,
    "issueCode" TEXT,
    "issueMessage" TEXT,
    "details" JSONB NOT NULL,

    CONSTRAINT "ChargeLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChargeRun_buildingId_period_status_idx" ON "ChargeRun"("buildingId", "period", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ChargeRun_period_buildingId_version_key" ON "ChargeRun"("period", "buildingId", "version");

-- CreateIndex
CREATE INDEX "ChargeLine_runId_idx" ON "ChargeLine"("runId");

-- CreateIndex
CREATE INDEX "ChargeLine_meterId_idx" ON "ChargeLine"("meterId");

-- CreateIndex
CREATE INDEX "ChargeLine_premiseId_idx" ON "ChargeLine"("premiseId");

-- AddForeignKey
ALTER TABLE "ChargeRun" ADD CONSTRAINT "ChargeRun_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargeRun" ADD CONSTRAINT "ChargeRun_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargeRun" ADD CONSTRAINT "ChargeRun_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargeLine" ADD CONSTRAINT "ChargeLine_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ChargeRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargeLine" ADD CONSTRAINT "ChargeLine_meterId_fkey" FOREIGN KEY ("meterId") REFERENCES "Meter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChargeLine" ADD CONSTRAINT "ChargeLine_premiseId_fkey" FOREIGN KEY ("premiseId") REFERENCES "Premise"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


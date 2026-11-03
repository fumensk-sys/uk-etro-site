-- CreateEnum
CREATE TYPE "MeterReadingKind" AS ENUM ('REGULAR', 'BOUNDARY');

-- CreateEnum
CREATE TYPE "MeterReadingStatus" AS ENUM ('SUBMITTED', 'CONFIRMED', 'RETURNED');

-- CreateEnum
CREATE TYPE "MeterReadingSource" AS ENUM ('STAFF', 'TENANT', 'IMPORT');

-- CreateEnum
CREATE TYPE "MeterEventKind" AS ENUM ('REPLACEMENT', 'RESET');

-- Журнал показаний Этапа 1 сохраняется: таблица переименовывается вместе с ключами
-- и индексом (Prisma по умолчанию удалил бы её столбцы). Модель LegacyMeterReading.
ALTER TABLE "MeterReading" RENAME TO "LegacyMeterReading";
ALTER TABLE "LegacyMeterReading" RENAME CONSTRAINT "MeterReading_pkey" TO "LegacyMeterReading_pkey";
ALTER TABLE "LegacyMeterReading" RENAME CONSTRAINT "MeterReading_premiseId_fkey" TO "LegacyMeterReading_premiseId_fkey";
ALTER TABLE "LegacyMeterReading" RENAME CONSTRAINT "MeterReading_recordedById_fkey" TO "LegacyMeterReading_recordedById_fkey";
ALTER INDEX "MeterReading_premiseId_type_readingDate_idx" RENAME TO "LegacyMeterReading_premiseId_type_readingDate_idx";

-- CreateTable
CREATE TABLE "MeterReading" (
    "id" TEXT NOT NULL,
    "meterId" TEXT NOT NULL,
    "kind" "MeterReadingKind" NOT NULL DEFAULT 'REGULAR',
    "period" TEXT NOT NULL,
    "readAt" DATE NOT NULL,
    "value" DECIMAL(18,4) NOT NULL,
    "photoFileId" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "source" "MeterReadingSource" NOT NULL DEFAULT 'STAFF',
    "status" "MeterReadingStatus" NOT NULL DEFAULT 'SUBMITTED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "previousId" TEXT,
    "activeKey" TEXT,
    "correctionReason" TEXT,
    "submittedById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "returnReason" TEXT,

    CONSTRAINT "MeterReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Meter" (
    "id" TEXT NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "resource" "MeterType" NOT NULL,
    "unit" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "premiseId" TEXT,
    "isShared" BOOLEAN NOT NULL DEFAULT false,
    "groupName" TEXT NOT NULL DEFAULT '',
    "responsibleId" TEXT,
    "installedAt" DATE NOT NULL,
    "initialValue" DECIMAL(18,4) NOT NULL,
    "coefficient" DECIMAL(12,4) NOT NULL DEFAULT 1,
    "note" TEXT NOT NULL DEFAULT '',
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Meter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeterEvent" (
    "id" TEXT NOT NULL,
    "meterId" TEXT NOT NULL,
    "kind" "MeterEventKind" NOT NULL,
    "occurredAt" DATE NOT NULL,
    "finalValue" DECIMAL(18,4) NOT NULL,
    "initialValue" DECIMAL(18,4) NOT NULL,
    "previousSerial" TEXT NOT NULL DEFAULT '',
    "newSerial" TEXT NOT NULL DEFAULT '',
    "coefficientBefore" DECIMAL(12,4),
    "coefficientAfter" DECIMAL(12,4),
    "reason" TEXT NOT NULL DEFAULT '',
    "photoFileId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,

    CONSTRAINT "MeterEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeterShare" (
    "id" TEXT NOT NULL,
    "meterId" TEXT NOT NULL,
    "premiseId" TEXT NOT NULL,
    "percent" DECIMAL(7,4) NOT NULL,

    CONSTRAINT "MeterShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tariff" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "resource" "MeterType" NOT NULL,
    "unit" TEXT NOT NULL,
    "price" DECIMAL(14,4) NOT NULL,
    "validFrom" DATE NOT NULL,
    "validTo" DATE,
    "buildingId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "previousId" TEXT,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Tariff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Meter_buildingId_idx" ON "Meter"("buildingId");

-- CreateIndex
CREATE INDEX "Meter_premiseId_idx" ON "Meter"("premiseId");

-- CreateIndex
CREATE UNIQUE INDEX "Meter_resource_serialNumber_key" ON "Meter"("resource", "serialNumber");

-- CreateIndex
CREATE INDEX "MeterEvent_meterId_occurredAt_idx" ON "MeterEvent"("meterId", "occurredAt");

-- CreateIndex
CREATE INDEX "MeterShare_premiseId_idx" ON "MeterShare"("premiseId");

-- CreateIndex
CREATE UNIQUE INDEX "MeterShare_meterId_premiseId_key" ON "MeterShare"("meterId", "premiseId");

-- CreateIndex
CREATE UNIQUE INDEX "Tariff_previousId_key" ON "Tariff"("previousId");

-- CreateIndex
CREATE INDEX "Tariff_resource_isCurrent_idx" ON "Tariff"("resource", "isCurrent");

-- CreateIndex
CREATE UNIQUE INDEX "MeterReading_previousId_key" ON "MeterReading"("previousId");

-- CreateIndex
CREATE UNIQUE INDEX "MeterReading_activeKey_key" ON "MeterReading"("activeKey");

-- CreateIndex
CREATE INDEX "MeterReading_meterId_period_idx" ON "MeterReading"("meterId", "period");

-- CreateIndex
CREATE INDEX "MeterReading_status_period_idx" ON "MeterReading"("status", "period");

-- AddForeignKey
ALTER TABLE "Meter" ADD CONSTRAINT "Meter_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Meter" ADD CONSTRAINT "Meter_premiseId_fkey" FOREIGN KEY ("premiseId") REFERENCES "Premise"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Meter" ADD CONSTRAINT "Meter_responsibleId_fkey" FOREIGN KEY ("responsibleId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_meterId_fkey" FOREIGN KEY ("meterId") REFERENCES "Meter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_previousId_fkey" FOREIGN KEY ("previousId") REFERENCES "MeterReading"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterReading" ADD CONSTRAINT "MeterReading_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterEvent" ADD CONSTRAINT "MeterEvent_meterId_fkey" FOREIGN KEY ("meterId") REFERENCES "Meter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterEvent" ADD CONSTRAINT "MeterEvent_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterEvent" ADD CONSTRAINT "MeterEvent_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterShare" ADD CONSTRAINT "MeterShare_meterId_fkey" FOREIGN KEY ("meterId") REFERENCES "Meter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeterShare" ADD CONSTRAINT "MeterShare_premiseId_fkey" FOREIGN KEY ("premiseId") REFERENCES "Premise"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tariff" ADD CONSTRAINT "Tariff_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tariff" ADD CONSTRAINT "Tariff_previousId_fkey" FOREIGN KEY ("previousId") REFERENCES "Tariff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tariff" ADD CONSTRAINT "Tariff_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


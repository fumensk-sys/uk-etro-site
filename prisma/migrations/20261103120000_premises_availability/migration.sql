-- CreateEnum
CREATE TYPE "PremiseVisibility" AS ENUM ('AUTO', 'SHOWN', 'HIDDEN');

-- AlterTable
ALTER TABLE "Premise" ADD COLUMN     "autoPublish" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "availabilityNoticeKey" TEXT,
ADD COLUMN     "plannedVacateAt" DATE,
ADD COLUMN     "readyAt" DATE,
ADD COLUMN     "readyConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "readyConfirmedById" TEXT,
ADD COLUMN     "visibility" "PremiseVisibility" NOT NULL DEFAULT 'AUTO';

-- CreateTable
CREATE TABLE "SiteSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteSetting_pkey" PRIMARY KEY ("key")
);

-- AddForeignKey
ALTER TABLE "Premise" ADD CONSTRAINT "Premise_readyConfirmedById_fkey" FOREIGN KEY ("readyConfirmedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteSetting" ADD CONSTRAINT "SiteSetting_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


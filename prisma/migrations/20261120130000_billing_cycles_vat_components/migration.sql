-- AlterEnum
ALTER TYPE "MeterType" ADD VALUE 'MAKEUP_WATER';

-- AlterTable
ALTER TABLE "ChargeLine" ADD COLUMN     "component" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Meter" ADD COLUMN     "periodStartDay" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Tariff" ADD COLUMN     "component" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "priceWithVat" DECIMAL(14,2),
ADD COLUMN     "vatRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- Ключ договора для импорта из двух баз 1С (контракт платформы, раздел 12).
-- Дублей быть не может: до этой миграции номер договора был уникален по всей таблице.

-- DropIndex
DROP INDEX "Contract_contractNumber_key";

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'manual';

-- CreateIndex
CREATE UNIQUE INDEX "Contract_source_contractNumber_key" ON "Contract"("source", "contractNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Contract_source_externalId_key" ON "Contract"("source", "externalId");


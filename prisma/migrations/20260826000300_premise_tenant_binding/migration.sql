-- AlterTable
ALTER TABLE "Premise" ADD COLUMN "tenantId" TEXT;

-- CreateIndex
CREATE INDEX "Premise_tenantId_idx" ON "Premise"("tenantId");

-- AddForeignKey
ALTER TABLE "Premise" ADD CONSTRAINT "Premise_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

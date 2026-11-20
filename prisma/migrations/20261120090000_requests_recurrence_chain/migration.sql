-- AlterTable
ALTER TABLE "Request" ADD COLUMN     "recurrenceAnchorDay" INTEGER,
ADD COLUMN     "recurrenceNominalAt" TIMESTAMP(3),
ADD COLUMN     "recurrenceSourceId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Request_recurrenceSourceId_key" ON "Request"("recurrenceSourceId");

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_recurrenceSourceId_fkey" FOREIGN KEY ("recurrenceSourceId") REFERENCES "Request"("id") ON DELETE SET NULL ON UPDATE CASCADE;


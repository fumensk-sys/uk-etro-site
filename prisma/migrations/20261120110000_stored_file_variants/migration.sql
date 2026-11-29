-- AlterTable
ALTER TABLE "StoredFile" ADD COLUMN     "variant" TEXT,
ADD COLUMN     "variantOfId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "StoredFile_variantOfId_variant_key" ON "StoredFile"("variantOfId", "variant");

-- AddForeignKey
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_variantOfId_fkey" FOREIGN KEY ("variantOfId") REFERENCES "StoredFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;


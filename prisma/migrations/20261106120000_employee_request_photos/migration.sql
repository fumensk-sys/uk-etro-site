-- CreateEnum
CREATE TYPE "RequestPhotoStage" AS ENUM ('BEFORE', 'AFTER', 'SIGNATURE');

-- CreateTable
CREATE TABLE "RequestPhoto" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "stage" "RequestPhotoStage" NOT NULL,
    "fileId" TEXT NOT NULL,
    "uploadedById" TEXT,
    "completionKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RequestPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RequestPhoto_fileId_key" ON "RequestPhoto"("fileId");

-- CreateIndex
CREATE INDEX "RequestPhoto_requestId_stage_createdAt_idx" ON "RequestPhoto"("requestId", "stage", "createdAt");

-- AddForeignKey
ALTER TABLE "RequestPhoto" ADD CONSTRAINT "RequestPhoto_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

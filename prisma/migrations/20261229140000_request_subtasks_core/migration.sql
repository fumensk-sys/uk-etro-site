-- Аддитивная миграция PR-B: 1-уровневые подзадачи (depth = 0 | 1),
-- участники (CO_ASSIGNEE | OBSERVER) и зависимости BLOCKS.
-- Request.slaDeadline остаётся DateTime NOT NULL.

-- CreateEnum
CREATE TYPE "RequestParticipantRole" AS ENUM ('CO_ASSIGNEE', 'OBSERVER');

-- AlterTable
ALTER TABLE "Request"
  ADD COLUMN "parentId" TEXT,
  ADD COLUMN "depth" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "subtaskSeq" INTEGER,
  ADD COLUMN "blockedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "RequestParticipant" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "RequestParticipantRole" NOT NULL,
    "addedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RequestParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RequestDependency" (
    "id" TEXT NOT NULL,
    "parentRequestId" TEXT NOT NULL,
    "fromRequestId" TEXT NOT NULL,
    "toRequestId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RequestDependency_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Request_parentId_subtaskSeq_key" ON "Request"("parentId", "subtaskSeq");

-- CreateIndex
CREATE INDEX "Request_parentId_createdAt_idx" ON "Request"("parentId", "createdAt");

-- CreateIndex (частичный индекс корневых заявок для списков и сводок)
CREATE INDEX "Request_root_status_createdAt_idx" ON "Request"("status", "createdAt" DESC) WHERE "parentId" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "RequestParticipant_requestId_userId_role_key" ON "RequestParticipant"("requestId", "userId", "role");

-- CreateIndex
CREATE INDEX "RequestParticipant_userId_role_idx" ON "RequestParticipant"("userId", "role");

-- CreateIndex
CREATE INDEX "RequestParticipant_requestId_role_idx" ON "RequestParticipant"("requestId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "RequestDependency_fromRequestId_toRequestId_key" ON "RequestDependency"("fromRequestId", "toRequestId");

-- CreateIndex
CREATE INDEX "RequestDependency_parentRequestId_idx" ON "RequestDependency"("parentRequestId");

-- CreateIndex
CREATE INDEX "RequestDependency_toRequestId_idx" ON "RequestDependency"("toRequestId");

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestParticipant" ADD CONSTRAINT "RequestParticipant_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestParticipant" ADD CONSTRAINT "RequestParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestParticipant" ADD CONSTRAINT "RequestParticipant_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestDependency" ADD CONSTRAINT "RequestDependency_parentRequestId_fkey" FOREIGN KEY ("parentRequestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestDependency" ADD CONSTRAINT "RequestDependency_fromRequestId_fkey" FOREIGN KEY ("fromRequestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestDependency" ADD CONSTRAINT "RequestDependency_toRequestId_fkey" FOREIGN KEY ("toRequestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestDependency" ADD CONSTRAINT "RequestDependency_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Check constraints (PG17)
ALTER TABLE "Request" ADD CONSTRAINT "Request_depth_parent_check"
  CHECK ("depth" IN (0, 1) AND (("parentId" IS NULL AND "depth" = 0) OR ("parentId" IS NOT NULL AND "depth" = 1)));

ALTER TABLE "RequestDependency" ADD CONSTRAINT "RequestDependency_no_self_ref_check"
  CHECK ("fromRequestId" <> "toRequestId");

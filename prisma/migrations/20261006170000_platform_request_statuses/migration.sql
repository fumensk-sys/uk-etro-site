-- Новые статусы заявки (ТЗ 3.2.2). Только ADD VALUE: новое значение enum нельзя использовать
-- в той же транзакции, поэтому данные и RequestEvent — следующей миграцией.

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "RequestStatus" ADD VALUE 'ASSIGNED';
ALTER TYPE "RequestStatus" ADD VALUE 'ACCEPTED';
ALTER TYPE "RequestStatus" ADD VALUE 'ON_APPROVAL';
ALTER TYPE "RequestStatus" ADD VALUE 'PAUSED';
ALTER TYPE "RequestStatus" ADD VALUE 'RETURNED';
ALTER TYPE "RequestStatus" ADD VALUE 'CANCELLED';


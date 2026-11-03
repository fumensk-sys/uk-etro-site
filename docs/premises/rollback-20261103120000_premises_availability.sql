-- Откат миграции 20261103120000_premises_availability (доступность помещений, ТЗ 3.7).
-- Запускать одной транзакцией: psql "${DATABASE_URL%%\?*}" -v ON_ERROR_STOP=1 -1 -f <этот файл>.
-- Удаляет видимость, плановую дату освобождения, готовность и автопубликацию помещений,
-- а также таблицу SiteSetting (правило показа на сайте). Данные Этапа 1 о помещениях
-- (статус, арендатор, площадь, цена) не меняются.

ALTER TABLE "SiteSetting" DROP CONSTRAINT "SiteSetting_updatedById_fkey";
DROP TABLE "SiteSetting";

ALTER TABLE "Premise" DROP CONSTRAINT "Premise_readyConfirmedById_fkey";
ALTER TABLE "Premise"
  DROP COLUMN "autoPublish",
  DROP COLUMN "availabilityNoticeKey",
  DROP COLUMN "plannedVacateAt",
  DROP COLUMN "readyAt",
  DROP COLUMN "readyConfirmedAt",
  DROP COLUMN "readyConfirmedById",
  DROP COLUMN "visibility";

DROP TYPE "PremiseVisibility";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261103120000_premises_availability';

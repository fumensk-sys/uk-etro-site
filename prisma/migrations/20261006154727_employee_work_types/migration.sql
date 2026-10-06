-- AlterTable
ALTER TABLE "Request" ADD COLUMN     "workTypeId" TEXT;

-- CreateTable
CREATE TABLE "WorkType" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "photosBeforeRequired" BOOLEAN NOT NULL DEFAULT false,
    "photosAfterRequired" BOOLEAN NOT NULL DEFAULT false,
    "slaHours" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkType_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkType_name_key" ON "WorkType"("name");

-- CreateIndex
CREATE INDEX "WorkType_category_idx" ON "WorkType"("category");

-- CreateIndex
CREATE INDEX "Request_workTypeId_idx" ON "Request"("workTypeId");

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_workTypeId_fkey" FOREIGN KEY ("workTypeId") REFERENCES "WorkType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Начальный справочник видов работ (ТЗ 3.2.4). Администратор меняет его в /admin/work-types;
-- состав и обязательность фото подтверждает заказчик.
INSERT INTO "WorkType" ("id", "name", "category", "photosBeforeRequired", "photosAfterRequired", "slaHours", "updatedAt") VALUES
  ('wt_plumbing',    'Сантехника',                        'PLUMBING',    true,  true,  24, CURRENT_TIMESTAMP),
  ('wt_electrical',  'Электрика',                         'ELECTRICAL',  false, true,  24, CURRENT_TIMESTAMP),
  ('wt_ventilation', 'Вентиляция и кондиционирование',    'VENTILATION', false, true,  48, CURRENT_TIMESTAMP),
  ('wt_cleaning',    'Клининг',                           'CLEANING',    false, true,  24, CURRENT_TIMESTAMP),
  ('wt_other',       'Прочие работы',                     'OTHER',       false, false, 72, CURRENT_TIMESTAMP);

-- Аддитивное пополнение справочника видов работ: «Строительные работы» (категория CONSTRUCTION).
-- Идемпотентно: повторное применение или предсозданная запись с тем же именем не вызывает ошибку.
INSERT INTO "WorkType" ("id", "name", "category", "photosBeforeRequired", "photosAfterRequired", "slaHours", "updatedAt")
VALUES ('wt_construction', 'Строительные работы', 'CONSTRUCTION', true, true, 72, CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;

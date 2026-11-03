-- Откат миграции 20261006180400_meters_registry (ТЗ 3.5, чат 5).
-- Удаляет таблицы реестра приборов Этапа 2 со ВСЕМИ их данными и возвращает
-- журнал показаний Этапа 1 на прежнее имя "MeterReading" с ключами и индексом.
-- Перед запуском: резервная копия БД и откат кода на релиз без модуля приборов.
-- Выполнять одной транзакцией: psql -v ON_ERROR_STOP=1 -1 -f <этот файл>

DROP TABLE "MeterShare";
DROP TABLE "MeterEvent";
DROP TABLE "MeterReading";
DROP TABLE "Tariff";
DROP TABLE "Meter";

DROP TYPE "MeterEventKind";
DROP TYPE "MeterReadingSource";
DROP TYPE "MeterReadingStatus";
DROP TYPE "MeterReadingKind";

ALTER INDEX "LegacyMeterReading_premiseId_type_readingDate_idx" RENAME TO "MeterReading_premiseId_type_readingDate_idx";
ALTER TABLE "LegacyMeterReading" RENAME CONSTRAINT "LegacyMeterReading_recordedById_fkey" TO "MeterReading_recordedById_fkey";
ALTER TABLE "LegacyMeterReading" RENAME CONSTRAINT "LegacyMeterReading_premiseId_fkey" TO "MeterReading_premiseId_fkey";
ALTER TABLE "LegacyMeterReading" RENAME CONSTRAINT "LegacyMeterReading_pkey" TO "MeterReading_pkey";
ALTER TABLE "LegacyMeterReading" RENAME TO "MeterReading";

-- Prisma должна считать миграцию непримененной.
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261006180400_meters_registry';

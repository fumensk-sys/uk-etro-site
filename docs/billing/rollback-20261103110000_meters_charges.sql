-- Откат миграции 20261103110000_meters_charges (ТЗ 3.5.4, чат 5).
-- Удаляет расчёты начислений со ВСЕМИ их строками. Реестр приборов, показания и
-- тарифы не трогает. Выполняется раньше отката 20261103100000_meters_registry:
-- строки расчётов ссылаются на приборы.
-- Перед запуском: резервная копия БД и откат кода на релиз без расчётов.
-- Выполнять одной транзакцией: psql -v ON_ERROR_STOP=1 -1 -f <этот файл>

DROP TABLE "ChargeLine";
DROP TABLE "ChargeRun";

DROP TYPE "ChargeLineStatus";
DROP TYPE "ChargeRunStatus";

-- Prisma должна считать миграцию непримененной.
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261103110000_meters_charges';

# Приборы учёта и начисления (ТЗ 3.5)

Модуль чата 5. Код: `lib/billing/`, модели — блок `// ===== 3.5 …` в конце
`prisma/schema.prisma`, флаг `UKETRO_FEATURE_METERS` (по умолчанию `false`).

## Миграция 20261006180400_meters_registry

Миграция не только добавляет таблицы. Она **переименовывает** таблицу Этапа 1
`"MeterReading"` в `"LegacyMeterReading"` вместе с первичным ключом, внешними
ключами и индексом, данные сохраняются. Освободившееся имя `"MeterReading"`
занимает новая таблица показаний с проверкой. Создаются таблицы `Meter`,
`MeterEvent`, `MeterShare`, `Tariff` и четыре enum.

### Что проверить на production перед миграцией

1. Резервная копия БД сделана и восстанавливается (как для любого релиза).
2. Таблица Этапа 1 на месте, и в БД ещё нет таблиц модуля:

   ```sql
   SELECT count(*) FROM "MeterReading";                       -- запомнить число N
   SELECT to_regclass('"LegacyMeterReading"'), to_regclass('"Meter"'),
          to_regclass('"Tariff"');                            -- все три NULL
   SELECT conname FROM pg_constraint
    WHERE conrelid = '"MeterReading"'::regclass ORDER BY 1;
   -- MeterReading_pkey, MeterReading_premiseId_fkey, MeterReading_recordedById_fkey
   SELECT indexname FROM pg_indexes WHERE tablename = 'MeterReading' ORDER BY 1;
   -- MeterReading_pkey, MeterReading_premiseId_type_readingDate_idx
   ```

   Если имена ключей или индекса отличаются, миграцию не запускать: она
   переименовывает их по этим именам и упадёт. Сообщить команде.
3. Миграции применяются по порядку: миграции платформы и других модулей
   Этапа 2 (`20261006145802` … `20261006180300`) раньше `20261006180400`.

### Проверка после миграции

```sql
SELECT count(*) FROM "LegacyMeterReading";   -- равно N
SELECT count(*) FROM "MeterReading";         -- 0, новая таблица
```

`npx prisma migrate status` — все миграции применены.

### Что временно перестаёт работать

- Маршруты Этапа 1 `GET/POST /api/premises/[id]/meters` и
  `DELETE /api/premises/[id]/meters/[readingId]`. В production они и так закрыты:
  их нет в allowlist `lib/stage1-surface.ts` (ответ 404), флаг `METERS = false`.
  В новом коде они читают `LegacyMeterReading` и будут заменены API реестра.
- Страница `/dashboard/meters` остаётся заглушкой до включения модуля.
- Других обращений к таблице в коде Этапа 1 нет (проверено поиском по `app`,
  `lib`, `components`, `scripts`).

Код прежнего слота (blue/green, `docs/DEPLOY.md`) после миграции обращается к
`"MeterReading"` только из этих закрытых маршрутов, поэтому откат **кода**
переключением на тёплый слот работает без отката БД.

### Откат БД

Нужен только если требуется вернуть схему к состоянию до миграции.

**Вариант А — обратный SQL** (данные Этапа 1 сохраняются, данные модуля
приборов удаляются):

1. Переключить трафик на слот без модуля приборов.
2. Сделать резервную копию.
3. Выполнить одной транзакцией:

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 \
     -f docs/billing/rollback-20261006180400_meters_registry.sql
   ```

   Скрипт удаляет `MeterShare`, `MeterEvent`, новую `MeterReading`, `Tariff`,
   `Meter` и их enum, переименовывает `LegacyMeterReading` обратно в
   `MeterReading` с ключами и индексом и удаляет запись миграции из
   `_prisma_migrations`.
4. Проверить: `SELECT count(*) FROM "MeterReading"` равно N, таблиц `Meter`
   и `LegacyMeterReading` нет.

Проверено на PostgreSQL 16: схема после отката совпадает с исходной
(`pg_dump -s`), строка Этапа 1 сохраняется, повторный `migrate deploy` снова
применяет миграцию.

**Вариант Б — восстановление из резервной копии**, сделанной перед миграцией.
Теряются все изменения БД после копии, не только модуля приборов; использовать,
если вариант А не прошёл.

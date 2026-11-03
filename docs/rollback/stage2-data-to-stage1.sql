-- Перевод ролей и статусов Этапа 2 в значения, которые знает код Этапа 1.
-- Нужен перед откатом кода на прежний релиз (docs/ROLLBACK.md, уровень 2).
-- Схему не меняет: история заявок, журнал и данные модулей остаются.
--
-- Только после свежей резервной копии и одной транзакцией:
--   psql "${DATABASE_URL%%\?*}" -v ON_ERROR_STOP=1 -1 -f docs/rollback/stage2-data-to-stage1.sql

-- Заявку без помещения (внешний адрес, ТЗ 3.1.1) код Этапа 1 прочитать не может,
-- а значения для неё нет. Тогда скрипт останавливается, ничего не изменив.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Request" WHERE "premiseId" IS NULL) THEN
    RAISE EXCEPTION 'Есть заявки без помещения: откат кода не поддерживается, см. docs/ROLLBACK.md';
  END IF;
END $$;

UPDATE "User"
   SET "role" = 'EMPLOYEE'
 WHERE "role"::text IN ('DEPT_HEAD', 'CONTRACT_OFFICER');

UPDATE "Request"
   SET "status" = (CASE "status"::text
       WHEN 'ASSIGNED' THEN 'NEW'
       WHEN 'ACCEPTED' THEN 'IN_PROGRESS'
       WHEN 'ON_APPROVAL' THEN 'IN_PROGRESS'
       WHEN 'RETURNED' THEN 'IN_PROGRESS'
       WHEN 'PAUSED' THEN 'CLARIFICATION'
       WHEN 'CANCELLED' THEN 'REJECTED'
     END)::"RequestStatus"
 WHERE "status"::text IN ('ASSIGNED', 'ACCEPTED', 'ON_APPROVAL', 'RETURNED', 'PAUSED', 'CANCELLED');

UPDATE "Lead"
   SET "status" = (CASE "status"::text
       WHEN 'IN_PROGRESS' THEN 'NEW'
       WHEN 'PROPOSAL' THEN 'NEW'
       WHEN 'AGREED' THEN 'PROCESSED'
       WHEN 'CLOSED' THEN 'PROCESSED'
     END)::"LeadStatus"
 WHERE "status"::text IN ('IN_PROGRESS', 'PROPOSAL', 'AGREED', 'CLOSED');

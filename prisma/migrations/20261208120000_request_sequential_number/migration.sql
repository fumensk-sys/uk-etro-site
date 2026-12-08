-- AlterTable
ALTER TABLE "Request" ADD COLUMN     "number" SERIAL NOT NULL;

-- Порядковые номера существующих заявок начиная с 1001 по порядку создания; дальше продолжает последовательность.
UPDATE "Request" AS r
SET "number" = 1000 + numbered.rn
FROM (SELECT "id", row_number() OVER (ORDER BY "createdAt" ASC, "id" ASC) AS rn FROM "Request") AS numbered
WHERE r."id" = numbered."id";

SELECT setval(
  pg_get_serial_sequence('"Request"', 'number'),
  GREATEST(1000, COALESCE((SELECT MAX("number") FROM "Request"), 1000)) + 1,
  false
);

-- CreateIndex
CREATE UNIQUE INDEX "Request_number_key" ON "Request"("number");

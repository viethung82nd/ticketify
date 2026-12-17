-- UC-M08: a counter stays taken until its till is CLOSED. A till handed over (CLOSE_REQUESTED)
-- still has its cash in the drawer, waiting for a manager to count it: nobody else opens there.
--
-- Stops, changing nothing, if a counter already has more than one till OPEN or CLOSE_REQUESTED
-- (possible before this migration: a handed-over till did not hold its counter). A manager closes
-- the extra ones first (docs/development/ROADMAP.md, "Quầy giữ tới khi chốt ca").
--
-- Undo:
--   DROP INDEX "pos_shifts_counter_id_open_key";
--   CREATE UNIQUE INDEX "pos_shifts_counter_id_open_key" ON "pos_shifts"("counter_id")
--     WHERE "status" = 'OPEN';

DO $$
DECLARE
  taken TEXT;
BEGIN
  SELECT string_agg(format('%s/%s (%s ca)', c."code", k."code", d.n), ', ' ORDER BY c."code", k."code")
  INTO taken
  FROM (
    SELECT "counter_id", count(*) AS n FROM "pos_shifts"
    WHERE "counter_id" IS NOT NULL AND "status" IN ('OPEN', 'CLOSE_REQUESTED')
    GROUP BY "counter_id" HAVING count(*) > 1
  ) d
  JOIN "counters" k ON k."id" = d."counter_id"
  JOIN "cinemas" c ON c."id" = k."cinema_id";
  IF taken IS NOT NULL THEN
    RAISE EXCEPTION 'Quầy có hơn một ca chưa chốt (OPEN hoặc CLOSE_REQUESTED): %. Quản lý chốt bớt các ca này rồi chạy lại migration.', taken;
  END IF;
END $$;

DROP INDEX "pos_shifts_counter_id_open_key";
-- One till not closed yet per counter (the service checks it too, under the counter's row lock).
CREATE UNIQUE INDEX "pos_shifts_counter_id_open_key" ON "pos_shifts"("counter_id")
  WHERE "status" IN ('OPEN', 'CLOSE_REQUESTED');

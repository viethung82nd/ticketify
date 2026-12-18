-- UC-M10: the most hours one employee may be rostered for on one cinema day (their shifts on
-- that work_date added up, a shift across midnight counting on the day it starts). A roster save
-- over it is refused; the roster grid warns from 8 hours. No screen edits it yet.
--
-- Undo:
--   ALTER TABLE "cinemas" DROP COLUMN "max_daily_shift_hours";

ALTER TABLE "cinemas"
  ADD COLUMN "max_daily_shift_hours" INTEGER NOT NULL DEFAULT 12,
  ADD CONSTRAINT "cinemas_max_daily_shift_hours_check"
    CHECK ("max_daily_shift_hours" BETWEEN 1 AND 24);

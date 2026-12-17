-- UC-M10: how many counter staff (POS_STAFF) a shift template needs. The roster grid marks a
-- shift with fewer as short ("thiếu N"); 0 means the shift needs none (no counter sales then).
-- Display only: a roster save is never refused for it. Every template, existing or created
-- later (trigger cinemas_default_shift_templates included), starts at 1. No screen edits it yet.
--
-- Undo:
--   ALTER TABLE "shift_templates" DROP COLUMN "min_counter_staff";

ALTER TABLE "shift_templates"
  ADD COLUMN "min_counter_staff" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "shift_templates_min_counter_staff_check"
    CHECK ("min_counter_staff" BETWEEN 0 AND 20);

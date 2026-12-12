-- UC-M06 kept at up to 100% of the amount due (STAFF_PLAN S6, 12/12/2026): the part of a counter
-- booking's discount a manager approved is stored on it, so a shift can show what it gave away.
-- bookings.discount alone cannot tell it apart from older audience discounts (UC-S04, dropped)
-- that an exchange carries over.
--
-- Data: bookings discounted before this come from their audit log (pos.discount_approved).
-- Undo: ALTER TABLE bookings DROP CONSTRAINT bookings_manager_discount_check,
-- DROP COLUMN manager_discount.

ALTER TABLE "bookings"
    ADD COLUMN "manager_discount" INTEGER NOT NULL DEFAULT 0;

UPDATE "bookings" b
SET "manager_discount" = (a."after" ->> 'discount')::int
FROM "audit_logs" a
WHERE a."action" = 'pos.discount_approved' AND a."entity_type" = 'booking'
  AND a."entity_id" = b."id"::text;

ALTER TABLE "bookings"
    ADD CONSTRAINT "bookings_manager_discount_check"
    CHECK ("manager_discount" >= 0 AND "manager_discount" <= "discount");

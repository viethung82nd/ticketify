-- The counter by cinema (STAFF_PLAN S14): a POS_STAFF works at every room of the cinema they are
-- assigned to (cinema_staff), so rooms added to it later are theirs without anyone ticking them.
-- staff_room_scopes stays for TICKET_CHECKER only. Counter shifts: at most one OPEN shift per
-- person (any cinema), and the cash the seller counted when ending a shift is kept on it.
--
-- Data: a POS_STAFF without a cinema gets the one cinema all their picked rooms belong to; their
-- picks are then dropped (they no longer narrow anything). A POS_STAFF whose picks span several
-- cinemas, or who has no cinema and no pick, is left as is and listed in a NOTICE: an admin gives
-- them a cinema (/admin/users). Find them again with:
--   SELECT u.email FROM users u LEFT JOIN cinema_staff cs ON cs.user_id = u.id
--   WHERE u.role = 'POS_STAFF' AND cs.user_id IS NULL;
--
-- Undo: DROP INDEX pos_shifts_staff_id_open_key; CREATE UNIQUE INDEX
-- pos_shifts_staff_id_cinema_id_open_key ON pos_shifts (staff_id, cinema_id) WHERE status = 'OPEN';
-- ALTER TABLE pos_shifts DROP CONSTRAINT pos_shifts_handover_check, DROP COLUMN handover_cash,
-- DROP COLUMN handover_expected, DROP COLUMN handover_variance, DROP COLUMN handover_note.
-- The POS_STAFF room picks deleted here are not restored by the undo (they would narrow the
-- counter again): re-pick them by hand if ever needed.

INSERT INTO cinema_staff (user_id, cinema_id, assigned_at)
SELECT u.id, min(r.cinema_id::text)::uuid, CURRENT_TIMESTAMP
FROM users u
JOIN staff_room_scopes srs ON srs.user_id = u.id
JOIN rooms r ON r.id = srs.room_id
WHERE u.role = 'POS_STAFF' AND NOT EXISTS (SELECT 1 FROM cinema_staff cs WHERE cs.user_id = u.id)
GROUP BY u.id
HAVING count(DISTINCT r.cinema_id) = 1;

DELETE FROM staff_room_scopes srs
USING users u, cinema_staff cs, rooms r
WHERE u.id = srs.user_id AND u.role = 'POS_STAFF' AND cs.user_id = u.id
  AND r.id = srs.room_id AND r.cinema_id = cs.cinema_id;

DO $$
DECLARE
    unresolved text;
BEGIN
    SELECT string_agg(u.email, ', ' ORDER BY u.email) INTO unresolved
    FROM users u
    WHERE u.role = 'POS_STAFF'
      AND (NOT EXISTS (SELECT 1 FROM cinema_staff cs WHERE cs.user_id = u.id)
           OR EXISTS (SELECT 1 FROM staff_room_scopes srs WHERE srs.user_id = u.id));
    IF unresolved IS NOT NULL THEN
        RAISE NOTICE 'POS_STAFF without a single cinema (assign one in /admin/users): %', unresolved;
    END IF;
END $$;

-- One OPEN shift per person, wherever it is.
DROP INDEX "pos_shifts_staff_id_cinema_id_open_key";
CREATE UNIQUE INDEX "pos_shifts_staff_id_open_key" ON "pos_shifts"("staff_id") WHERE "status" = 'OPEN';

-- The seller's count when ending the shift (CLOSE_REQUESTED): expected is the till's system cash
-- at that moment, variance = counted − expected. The manager's count at closing stays cash_actual.
ALTER TABLE "pos_shifts"
    ADD COLUMN "handover_cash" INTEGER,
    ADD COLUMN "handover_expected" INTEGER,
    ADD COLUMN "handover_variance" INTEGER,
    ADD COLUMN "handover_note" TEXT,
    ADD CONSTRAINT "pos_shifts_handover_check" CHECK (
        ("handover_cash" IS NULL AND "handover_expected" IS NULL AND "handover_variance" IS NULL)
        OR ("handover_cash" >= 0 AND "handover_expected" IS NOT NULL
            AND "handover_variance" = "handover_cash" - "handover_expected"));

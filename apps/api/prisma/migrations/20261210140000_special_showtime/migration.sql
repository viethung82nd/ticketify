-- Special showtimes (ROADMAP C.3d): an early screening, a premiere, a fan event. Cinema chains
-- exclude them from their deals, so a special showtime locks no member price (members-only rules
-- are skipped when it is created) and a hold on it refuses a voucher. Set when the showtime is
-- created; its prices are locked then, so it is not edited afterwards.
--
-- Expand only: one column with a default; every existing showtime is a regular one.
--
-- Rollback: ALTER TABLE "showtimes" DROP COLUMN "is_special";

ALTER TABLE "showtimes" ADD COLUMN "is_special" BOOLEAN NOT NULL DEFAULT false;

-- Foundation for the extended use cases (docs/USE_CASES_PLAN.md, W0, 12/2026).
--
-- Expand only: new enum values, two new enums and two columns with defaults. No existing row
-- changes meaning; the previous application version never writes the new values.
--   - role: CINEMA_MANAGER, POS_STAFF, TICKET_CHECKER (UC-A08). STAFF stays and keeps meaning
--     "ticket checker" for the accounts that already have it.
--   - payment_status: REFUNDED (decision D2): an admin marks a REFUND_REQUIRED attempt refunded
--     once the money went back outside the system.
--   - room_format + rooms.format (UC-A06 pricing by room format), default F2D.
--   - sales_channel + bookings.channel (decision D4), default WEB.
--
-- Rollback: drop the two columns and the two types; enum values cannot be dropped in PostgreSQL
-- and unused ones are harmless, so they stay (hence IF NOT EXISTS on re-apply).
--   ALTER TABLE "rooms" DROP COLUMN "format";
--   ALTER TABLE "bookings" DROP COLUMN "channel";
--   DROP TYPE "room_format"; DROP TYPE "sales_channel";

-- AlterEnum
ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'CINEMA_MANAGER';
ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'POS_STAFF';
ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'TICKET_CHECKER';
ALTER TYPE "payment_status" ADD VALUE IF NOT EXISTS 'REFUNDED';

-- CreateEnum
CREATE TYPE "room_format" AS ENUM ('F2D', 'F3D', 'IMAX', 'F4DX');
CREATE TYPE "sales_channel" AS ENUM ('WEB', 'POS', 'KIOSK');

-- AlterTable
ALTER TABLE "rooms" ADD COLUMN "format" "room_format" NOT NULL DEFAULT 'F2D';
ALTER TABLE "bookings" ADD COLUMN "channel" "sales_channel" NOT NULL DEFAULT 'WEB';

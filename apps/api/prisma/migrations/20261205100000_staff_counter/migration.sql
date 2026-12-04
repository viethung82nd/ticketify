-- Counter staff (UC-S01–S06, docs/STAFF_PLAN.md, 12/2026).
--
-- Expand only: enum values, two columns with defaults, one nullable column, three new tables.
-- New enum values are compared as text in the CHECKs below: Postgres refuses a value added by
-- ALTER TYPE ... ADD VALUE inside the same transaction.
--
-- Rollback: DROP TABLE "concession_order_items", "concession_orders", "seat_incidents";
--   ALTER TABLE "bookings" DROP COLUMN "customer_phone";
--   ALTER TABLE "booking_seats" DROP COLUMN "audience", DROP COLUMN "audience_discount";
--   DROP TYPE "audience". Enum values cannot be dropped; unused values are harmless.

-- CreateEnum
CREATE TYPE "audience" AS ENUM ('ADULT', 'STUDENT', 'CHILD_SENIOR');

-- AlterEnum
ALTER TYPE "payment_provider" ADD VALUE 'CASH';
ALTER TYPE "payment_provider" ADD VALUE 'CARD_POS';

-- AlterEnum
ALTER TYPE "showtime_seat_status" ADD VALUE 'BLOCKED';

-- AlterTable
ALTER TABLE "booking_seats" ADD COLUMN     "audience" "audience" NOT NULL DEFAULT 'ADULT',
ADD COLUMN     "audience_discount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "customer_phone" TEXT;

-- CreateTable
CREATE TABLE "seat_incidents" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "seat_id" UUID NOT NULL,
    "showtime_id" UUID,
    "reason" TEXT NOT NULL,
    "opened_by_id" UUID NOT NULL,
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seat_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "concession_orders" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "staff_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "method" "payment_provider" NOT NULL,
    "total" INTEGER NOT NULL,
    "cash_received" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "concession_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "concession_order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "combo_id" UUID NOT NULL,
    "combo_name" TEXT NOT NULL,
    "unit_price" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "concession_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "seat_incidents_room_id_resolved_at_idx" ON "seat_incidents"("room_id", "resolved_at");

-- CreateIndex
CREATE INDEX "seat_incidents_seat_id_idx" ON "seat_incidents"("seat_id");

-- CreateIndex
CREATE INDEX "seat_incidents_showtime_id_idx" ON "seat_incidents"("showtime_id");

-- CreateIndex
CREATE UNIQUE INDEX "concession_orders_code_key" ON "concession_orders"("code");

-- CreateIndex
CREATE INDEX "concession_orders_created_at_idx" ON "concession_orders"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "concession_orders_staff_id_idempotency_key_key" ON "concession_orders"("staff_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "concession_order_items_order_id_idx" ON "concession_order_items"("order_id");

-- CreateIndex
CREATE INDEX "concession_order_items_combo_id_idx" ON "concession_order_items"("combo_id");

-- AddForeignKey
ALTER TABLE "seat_incidents" ADD CONSTRAINT "seat_incidents_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_incidents" ADD CONSTRAINT "seat_incidents_seat_id_fkey" FOREIGN KEY ("seat_id") REFERENCES "seats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_incidents" ADD CONSTRAINT "seat_incidents_showtime_id_fkey" FOREIGN KEY ("showtime_id") REFERENCES "showtimes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_incidents" ADD CONSTRAINT "seat_incidents_opened_by_id_fkey" FOREIGN KEY ("opened_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_incidents" ADD CONSTRAINT "seat_incidents_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "concession_orders" ADD CONSTRAINT "concession_orders_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "concession_order_items" ADD CONSTRAINT "concession_order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "concession_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "concession_order_items" ADD CONSTRAINT "concession_order_items_combo_id_fkey" FOREIGN KEY ("combo_id") REFERENCES "combos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written (prisma/README.md).

-- A BLOCKED seat belongs to no booking.
ALTER TABLE "showtime_seats" ADD CONSTRAINT "showtime_seats_blocked_check"
  CHECK ("status"::text <> 'BLOCKED' OR "booking_id" IS NULL);

-- A counter discount never exceeds the seat price.
ALTER TABLE "booking_seats" ADD CONSTRAINT "booking_seats_audience_discount_check"
  CHECK ("audience_discount" >= 0 AND "audience_discount" <= "price");

-- One open incident per seat and showtime; NULL showtime = the whole room.
CREATE UNIQUE INDEX "seat_incidents_open_key" ON "seat_incidents"
  ("seat_id", COALESCE("showtime_id", '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE "resolved_at" IS NULL;
ALTER TABLE "seat_incidents" ADD CONSTRAINT "seat_incidents_reason_check"
  CHECK (length(btrim("reason")) BETWEEN 1 AND 500);

-- Counter snack orders are paid on the spot, in cash or on the counter terminal.
ALTER TABLE "concession_orders" ADD CONSTRAINT "concession_orders_method_check"
  CHECK ("method"::text IN ('CASH', 'CARD_POS'));
ALTER TABLE "concession_orders" ADD CONSTRAINT "concession_orders_cash_check"
  CHECK ("total" >= 0 AND (("method"::text = 'CASH') = ("cash_received" IS NOT NULL))
    AND ("cash_received" IS NULL OR "cash_received" >= "total"));
ALTER TABLE "concession_order_items" ADD CONSTRAINT "concession_order_items_values_check"
  CHECK ("quantity" > 0 AND "unit_price" >= 0);

-- Products, combo contents and stock held per booking (UC-A04, docs/USE_CASES_PLAN.md, 12/2026).
--
-- A combo is made of products (popcorn, a drink) in fixed quantities; a combo without any product
-- (every combo before this migration) has no stock limit. Stock is counted per product, for the
-- one cinema (decision D1). A hold takes the stock its combos need with a conditional UPDATE
-- (`stock_quantity >= n`) and records it in booking_stock_reservations; an expiry or cancel gives
-- it back exactly once (RESERVED → RELEASED), a payment keeps it (→ CONSUMED). Same shape as
-- voucher_usages (ROADMAP 5.2).
--
-- Expand only: new enum and tables; nothing existing changes.
--
-- Rollback: DROP TABLE "booking_stock_reservations", "combo_items", "products";
--   DROP TYPE "stock_reservation_status";

-- CreateEnum
CREATE TYPE "stock_reservation_status" AS ENUM ('RESERVED', 'CONSUMED', 'RELEASED');

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "stock_quantity" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "combo_items" (
    "combo_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "combo_items_pkey" PRIMARY KEY ("combo_id","product_id")
);

-- CreateTable
CREATE TABLE "booking_stock_reservations" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" "stock_reservation_status" NOT NULL DEFAULT 'RESERVED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_stock_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "products_name_key" ON "products"("name");
CREATE INDEX "combo_items_product_id_idx" ON "combo_items"("product_id");
CREATE UNIQUE INDEX "booking_stock_reservations_booking_id_product_id_key" ON "booking_stock_reservations"("booking_id", "product_id");
CREATE INDEX "booking_stock_reservations_product_id_idx" ON "booking_stock_reservations"("product_id");

-- AddForeignKey
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_combo_id_fkey" FOREIGN KEY ("combo_id") REFERENCES "combos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_stock_reservations" ADD CONSTRAINT "booking_stock_reservations_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "booking_stock_reservations" ADD CONSTRAINT "booking_stock_reservations_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written constraints (prisma/README.md)
ALTER TABLE "products" ADD CONSTRAINT "products_stock_check" CHECK ("stock_quantity" >= 0);
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "booking_stock_reservations"
  ADD CONSTRAINT "booking_stock_reservations_quantity_check" CHECK ("quantity" > 0);

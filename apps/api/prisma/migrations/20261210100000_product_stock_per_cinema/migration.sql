-- Product stock per cinema (ROADMAP C.2). Until now `products.stock_quantity` was one number for
-- the whole chain (decision D1, one cinema), so a sale at one cinema took the units of another.
-- Products stay one catalogue; how many units each cinema has moves to product_stocks. A cinema
-- without a row for a product has none of it. Counter snack orders (concession_orders) now record
-- the cinema they were sold at, since they take that cinema's stock.
--
-- Data: the stock there was belonged to the only cinema of the time, MAIN (created by the
-- multi_cinema migration), so it is copied there; concession orders made before this migration
-- are put at MAIN too. Then products.stock_quantity is dropped.
--
-- Rollback: ALTER TABLE "products" ADD COLUMN "stock_quantity" INTEGER NOT NULL DEFAULT 0;
--   UPDATE "products" p SET "stock_quantity" = coalesce((SELECT sum(quantity) FROM "product_stocks"
--     s WHERE s.product_id = p.id), 0);
--   ALTER TABLE "products" ADD CONSTRAINT "products_stock_check" CHECK ("stock_quantity" >= 0);
--   DROP TABLE "product_stocks"; ALTER TABLE "concession_orders" DROP COLUMN "cinema_id";

-- CreateTable
CREATE TABLE "product_stocks" (
    "product_id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_stocks_pkey" PRIMARY KEY ("product_id","cinema_id")
);

-- CreateIndex
CREATE INDEX "product_stocks_cinema_id_idx" ON "product_stocks"("cinema_id");

-- AddForeignKey
ALTER TABLE "product_stocks" ADD CONSTRAINT "product_stocks_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_stocks" ADD CONSTRAINT "product_stocks_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written constraint (prisma/README.md)
ALTER TABLE "product_stocks" ADD CONSTRAINT "product_stocks_quantity_check" CHECK ("quantity" >= 0);

-- The stock so far was MAIN's.
INSERT INTO "product_stocks" ("product_id", "cinema_id", "quantity", "updated_at")
SELECT p."id", c."id", p."stock_quantity", p."updated_at"
FROM "products" p CROSS JOIN "cinemas" c
WHERE c."code" = 'MAIN' AND p."stock_quantity" > 0;

ALTER TABLE "products" DROP CONSTRAINT "products_stock_check";
ALTER TABLE "products" DROP COLUMN "stock_quantity";

-- Counter snack orders: the cinema they took stock from.
ALTER TABLE "concession_orders" ADD COLUMN "cinema_id" UUID;
UPDATE "concession_orders" SET "cinema_id" = (SELECT "id" FROM "cinemas" WHERE "code" = 'MAIN');
ALTER TABLE "concession_orders" ALTER COLUMN "cinema_id" SET NOT NULL;
CREATE INDEX "concession_orders_cinema_id_created_at_idx" ON "concession_orders"("cinema_id", "created_at");
ALTER TABLE "concession_orders" ADD CONSTRAINT "concession_orders_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

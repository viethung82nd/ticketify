-- UC-M07: the cinema's snack stock. Per cinema and product: a pause switch (MC-22) and a
-- low-stock warning level; every change of a quantity is written to inventory_transactions by a
-- trigger (MC-23), whatever flow made it: a manual move says what it is through transaction-local
-- settings (ticketify.inventory_type / _reason / _actor / _ref); any other change (holds, expiry,
-- payment, counter sales, refunds) is recorded as SALE or RETURN by its sign, actor = system.
--
-- Undo: DROP TRIGGER product_stocks_history ON product_stocks; DROP FUNCTION
-- record_inventory_transaction(); DROP TABLE inventory_transactions; DROP TYPE inventory_txn_type;
-- ALTER TABLE product_stocks DROP COLUMN sale_paused, DROP COLUMN min_quantity;

ALTER TABLE "product_stocks"
    ADD COLUMN "sale_paused" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "min_quantity" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "product_stocks" ADD CONSTRAINT "product_stocks_min_quantity_check" CHECK ("min_quantity" >= 0);

CREATE TYPE "inventory_txn_type" AS ENUM ('RECEIPT', 'ADJUSTMENT', 'WRITE_OFF', 'SALE', 'RETURN');

CREATE TABLE "inventory_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    -- Order of the changes inside one instant (several rows share created_at in a transaction).
    "seq" BIGSERIAL NOT NULL,
    "cinema_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "type" "inventory_txn_type" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "reason" TEXT,
    "actor_id" UUID,
    "reference" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inventory_transactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_transactions_quantity_check" CHECK ("quantity" <> 0)
);

CREATE INDEX "inventory_transactions_cinema_id_created_at_idx" ON "inventory_transactions"("cinema_id", "created_at");
CREATE INDEX "inventory_transactions_product_id_idx" ON "inventory_transactions"("product_id");

ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION record_inventory_transaction() RETURNS trigger AS $$
DECLARE
    delta INTEGER := NEW.quantity - (CASE WHEN TG_OP = 'INSERT' THEN 0 ELSE OLD.quantity END);
    kind TEXT := NULLIF(current_setting('ticketify.inventory_type', true), '');
BEGIN
    IF delta = 0 THEN
        RETURN NEW;
    END IF;
    INSERT INTO inventory_transactions
        (cinema_id, product_id, type, quantity, balance_after, reason, actor_id, reference, created_at)
    VALUES (
        NEW.cinema_id,
        NEW.product_id,
        COALESCE(kind, CASE WHEN delta < 0 THEN 'SALE' ELSE 'RETURN' END)::inventory_txn_type,
        delta,
        NEW.quantity,
        NULLIF(current_setting('ticketify.inventory_reason', true), ''),
        NULLIF(current_setting('ticketify.inventory_actor', true), '')::uuid,
        NULLIF(current_setting('ticketify.inventory_ref', true), ''),
        NEW.updated_at
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER product_stocks_history
    AFTER INSERT OR UPDATE OF quantity ON product_stocks
    FOR EACH ROW EXECUTE FUNCTION record_inventory_transaction();

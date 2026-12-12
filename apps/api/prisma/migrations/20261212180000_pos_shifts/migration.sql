-- UC-M08: counter shifts and end-of-day cash reconciliation (MC-15). Every counter money movement
-- (POS ticket payment, exchange top-up, snack order, counter refund) points at the OPEN shift of
-- the person who handled it, opened automatically at their first one. A manager closes a shift
-- with the counted cash; a difference needs an explanation. A trigger refuses any row pointing
-- at, or moved away from, a shift that is not OPEN: a closed shift's transactions are locked.
--
-- Undo: DROP TRIGGER … (3); DROP FUNCTION pos_shift_must_be_open(); ALTER TABLE payments,
-- concession_orders, refund_requests DROP COLUMN pos_shift_id; DROP TABLE pos_shifts;
-- DROP TYPE pos_shift_status;

CREATE TYPE "pos_shift_status" AS ENUM ('OPEN', 'CLOSE_REQUESTED', 'CLOSED');

CREATE TABLE "pos_shifts" (
    "id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "status" "pos_shift_status" NOT NULL DEFAULT 'OPEN',
    "opening_float" INTEGER NOT NULL DEFAULT 0,
    "opened_at" TIMESTAMPTZ(3) NOT NULL,
    "close_requested_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_id" UUID,
    "cash_sales" INTEGER,
    "card_sales" INTEGER,
    "cash_refunds" INTEGER,
    "cash_system" INTEGER,
    "cash_actual" INTEGER,
    "diff" INTEGER,
    "explanation" TEXT,
    "denominations" JSONB,

    CONSTRAINT "pos_shifts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pos_shifts_opening_float_check" CHECK ("opening_float" >= 0),
    CONSTRAINT "pos_shifts_cash_actual_check" CHECK ("cash_actual" IS NULL OR "cash_actual" >= 0),
    CONSTRAINT "pos_shifts_closed_check" CHECK (
        "status" <> 'CLOSED' OR ("closed_at" IS NOT NULL AND "closed_by_id" IS NOT NULL
            AND "cash_system" IS NOT NULL AND "cash_actual" IS NOT NULL AND "diff" IS NOT NULL)),
    CONSTRAINT "pos_shifts_diff_check" CHECK ("diff" IS NULL OR "diff" = "cash_actual" - "cash_system"),
    CONSTRAINT "pos_shifts_explanation_check" CHECK (
        "diff" IS NULL OR "diff" = 0 OR length(btrim(coalesce("explanation", ''))) > 0)
);

-- One OPEN shift per person and cinema.
CREATE UNIQUE INDEX "pos_shifts_staff_id_cinema_id_open_key" ON "pos_shifts"("staff_id", "cinema_id") WHERE "status" = 'OPEN';
CREATE INDEX "pos_shifts_cinema_id_opened_at_idx" ON "pos_shifts"("cinema_id", "opened_at");

ALTER TABLE "pos_shifts" ADD CONSTRAINT "pos_shifts_cinema_id_fkey" FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_shifts" ADD CONSTRAINT "pos_shifts_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_shifts" ADD CONSTRAINT "pos_shifts_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payments" ADD COLUMN "pos_shift_id" UUID;
ALTER TABLE "concession_orders" ADD COLUMN "pos_shift_id" UUID;
ALTER TABLE "refund_requests" ADD COLUMN "pos_shift_id" UUID;
ALTER TABLE "payments" ADD CONSTRAINT "payments_pos_shift_id_fkey" FOREIGN KEY ("pos_shift_id") REFERENCES "pos_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "concession_orders" ADD CONSTRAINT "concession_orders_pos_shift_id_fkey" FOREIGN KEY ("pos_shift_id") REFERENCES "pos_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_pos_shift_id_fkey" FOREIGN KEY ("pos_shift_id") REFERENCES "pos_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "payments_pos_shift_id_idx" ON "payments"("pos_shift_id");
CREATE INDEX "concession_orders_pos_shift_id_idx" ON "concession_orders"("pos_shift_id");
CREATE INDEX "refund_requests_pos_shift_id_idx" ON "refund_requests"("pos_shift_id");

CREATE FUNCTION pos_shift_must_be_open() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.pos_shift_id IS NOT DISTINCT FROM OLD.pos_shift_id THEN
        RETURN NEW;
    END IF;
    IF NEW.pos_shift_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM pos_shifts WHERE id = NEW.pos_shift_id AND status = 'OPEN') THEN
        RAISE EXCEPTION 'pos shift % is not open', NEW.pos_shift_id USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.pos_shift_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM pos_shifts WHERE id = OLD.pos_shift_id AND status = 'CLOSED') THEN
        RAISE EXCEPTION 'pos shift % is closed: its transactions are locked', OLD.pos_shift_id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER payments_pos_shift_open BEFORE INSERT OR UPDATE OF pos_shift_id ON payments
    FOR EACH ROW EXECUTE FUNCTION pos_shift_must_be_open();
CREATE TRIGGER concession_orders_pos_shift_open BEFORE INSERT OR UPDATE OF pos_shift_id ON concession_orders
    FOR EACH ROW EXECUTE FUNCTION pos_shift_must_be_open();
CREATE TRIGGER refund_requests_pos_shift_open BEFORE INSERT OR UPDATE OF pos_shift_id ON refund_requests
    FOR EACH ROW EXECUTE FUNCTION pos_shift_must_be_open();

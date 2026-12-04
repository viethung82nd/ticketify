-- Payment reconciliation against gateway statements (UC-A09, docs/USE_CASES_PLAN.md, 12/2026).
--
-- An admin imports a statement (CSV) exported from a gateway's merchant portal. One import is one
-- reconciliation_batches row; the same file (same provider and content, by SHA-256) can only be
-- imported once (UNIQUE file_hash), so importing it again returns the first result unchanged.
-- Each statement line, and each payment the statement should have listed but did not, is one
-- reconciliation_lines row with its verdict. payments.reconciled_at is set the first time a
-- statement line matches a payment exactly; it is never cleared.
--
-- Expand only: a new enum, new tables and a nullable column.
--
-- Rollback: DROP TABLE "reconciliation_lines", "reconciliation_batches";
--   ALTER TABLE "payments" DROP COLUMN "reconciled_at"; DROP TYPE "reconciliation_line_status";

-- CreateEnum
CREATE TYPE "reconciliation_line_status" AS ENUM ('RECONCILED', 'MISSING_IN_SYSTEM', 'MISSING_IN_STATEMENT', 'AMOUNT_MISMATCH');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "reconciled_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "reconciliation_batches" (
    "id" UUID NOT NULL,
    "provider" "payment_provider" NOT NULL,
    "file_hash" TEXT NOT NULL,
    "file_name" TEXT,
    "imported_by" UUID,
    "period_from" TIMESTAMPTZ(3) NOT NULL,
    "period_to" TIMESTAMPTZ(3) NOT NULL,
    "line_count" INTEGER NOT NULL,
    "reconciled_count" INTEGER NOT NULL,
    "missing_in_system_count" INTEGER NOT NULL,
    "missing_in_statement_count" INTEGER NOT NULL,
    "amount_mismatch_count" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reconciliation_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_lines" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "status" "reconciliation_line_status" NOT NULL,
    "line_no" INTEGER,
    "provider_transaction_id" TEXT,
    "statement_amount" INTEGER,
    "paid_at" TIMESTAMPTZ(3),
    "payment_id" UUID,
    "system_amount" INTEGER,

    CONSTRAINT "reconciliation_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_batches_file_hash_key" ON "reconciliation_batches"("file_hash");

-- CreateIndex
CREATE INDEX "reconciliation_batches_created_at_idx" ON "reconciliation_batches"("created_at");

-- CreateIndex
CREATE INDEX "reconciliation_lines_batch_id_status_idx" ON "reconciliation_lines"("batch_id", "status");

-- CreateIndex
CREATE INDEX "reconciliation_lines_payment_id_idx" ON "reconciliation_lines"("payment_id");

-- AddForeignKey
ALTER TABLE "reconciliation_batches" ADD CONSTRAINT "reconciliation_batches_imported_by_fkey" FOREIGN KEY ("imported_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_lines" ADD CONSTRAINT "reconciliation_lines_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "reconciliation_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_lines" ADD CONSTRAINT "reconciliation_lines_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written (not expressible in schema.prisma; see prisma/README.md).

-- Counts never go below 0 and always add up to the lines of the batch.
ALTER TABLE "reconciliation_batches" ADD CONSTRAINT "reconciliation_batches_counts_check" CHECK (
  "reconciled_count" >= 0 AND "missing_in_system_count" >= 0
  AND "missing_in_statement_count" >= 0 AND "amount_mismatch_count" >= 0
  AND "line_count" = "reconciled_count" + "missing_in_system_count"
    + "missing_in_statement_count" + "amount_mismatch_count"
  AND "period_from" <= "period_to"
);

-- A line from the statement has its number, id and amount; a payment the statement left out has
-- none of them. Every verdict but MISSING_IN_SYSTEM names the payment it is about.
ALTER TABLE "reconciliation_lines" ADD CONSTRAINT "reconciliation_lines_shape_check" CHECK (
  CASE "status"
    WHEN 'MISSING_IN_STATEMENT' THEN "line_no" IS NULL AND "statement_amount" IS NULL
      AND "payment_id" IS NOT NULL AND "system_amount" IS NOT NULL
    WHEN 'MISSING_IN_SYSTEM' THEN "line_no" IS NOT NULL AND "statement_amount" IS NOT NULL
      AND "provider_transaction_id" IS NOT NULL
    ELSE "line_no" IS NOT NULL AND "statement_amount" IS NOT NULL
      AND "provider_transaction_id" IS NOT NULL
      AND "payment_id" IS NOT NULL AND "system_amount" IS NOT NULL
  END
);

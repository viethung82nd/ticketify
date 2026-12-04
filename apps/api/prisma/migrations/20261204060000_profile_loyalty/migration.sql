-- Profile, loyalty points and member tiers, email change by OTP (UC-C02, docs/USE_CASES_PLAN.md,
-- 12/2026).
--
-- users gain a date of birth, a tier (MEMBER < VIP < VVIP: the enum order is the rank, so
-- GREATEST(tier, x) never downgrades), the lifetime spend that decides it, and the points balance
-- (CHECK >= 0: the row lock of the UPDATE that changes it is what keeps two spends from going
-- below 0). Every change of the balance is one row of loyalty_point_ledger; one EARN per booking
-- (partial unique index), so a payment confirmed twice never pays points twice.
-- email_otps: a code mailed to the NEW address; only its hash is stored.
--
-- Expand only: new enums, tables and nullable or defaulted columns.
--
-- Rollback: DROP TABLE "email_otps", "loyalty_point_ledger"; ALTER TABLE "users" DROP COLUMN
--   "date_of_birth", DROP COLUMN "tier", DROP COLUMN "lifetime_spend", DROP COLUMN
--   "points_balance"; DROP TYPE "loyalty_reason", "member_tier";

-- CreateEnum
CREATE TYPE "member_tier" AS ENUM ('MEMBER', 'VIP', 'VVIP');

-- CreateEnum
CREATE TYPE "loyalty_reason" AS ENUM ('EARN', 'REDEEM', 'REFUND', 'EXPIRE', 'ADJUST');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "date_of_birth" DATE,
ADD COLUMN     "lifetime_spend" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "points_balance" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tier" "member_tier" NOT NULL DEFAULT 'MEMBER';

-- CreateTable
CREATE TABLE "loyalty_point_ledger" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" "loyalty_reason" NOT NULL,
    "booking_id" UUID,
    "expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_point_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_otps" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "new_email" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_otps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "loyalty_point_ledger_user_id_created_at_idx" ON "loyalty_point_ledger"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "loyalty_point_ledger_booking_id_idx" ON "loyalty_point_ledger"("booking_id");

-- CreateIndex
CREATE INDEX "email_otps_user_id_created_at_idx" ON "email_otps"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "loyalty_point_ledger" ADD CONSTRAINT "loyalty_point_ledger_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_point_ledger" ADD CONSTRAINT "loyalty_point_ledger_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_otps" ADD CONSTRAINT "email_otps_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written (prisma/README.md): Prisma does not diff CHECKs or partial indexes.
ALTER TABLE "users" ADD CONSTRAINT "users_loyalty_check"
  CHECK ("points_balance" >= 0 AND "lifetime_spend" >= 0);
ALTER TABLE "loyalty_point_ledger" ADD CONSTRAINT "loyalty_point_ledger_delta_check"
  CHECK ("delta" <> 0);
ALTER TABLE "email_otps" ADD CONSTRAINT "email_otps_attempts_check" CHECK ("attempts" >= 0);
CREATE UNIQUE INDEX "loyalty_point_ledger_one_earn_per_booking"
  ON "loyalty_point_ledger" ("booking_id") WHERE "reason" = 'EARN';

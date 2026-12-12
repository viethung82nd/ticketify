-- Multi-cinema operations, Phase A (docs/implementation/multi-cinema-architecture.md MC-3, MC-5,
-- MC-7). Expand-only: two nullable columns and one new table; no existing row changes.
--
-- Undo: DROP TABLE "cinema_staff"; ALTER TABLE "users" DROP COLUMN "manager_pin_hash";
--       ALTER TABLE "audit_logs" DROP COLUMN "cinema_id";

-- MC-3: the one cinema a POS_STAFF or TICKET_CHECKER works for. PK on user_id: never two cinemas.
CREATE TABLE "cinema_staff" (
    "user_id" UUID NOT NULL,
    "cinema_id" UUID NOT NULL,
    "assigned_by_id" UUID,
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cinema_staff_pkey" PRIMARY KEY ("user_id")
);
CREATE INDEX "cinema_staff_cinema_id_idx" ON "cinema_staff"("cinema_id");
-- Target of composite foreign keys (staff_shifts): a row tied to a member of staff is tied to their
-- cinema too, so it can never name another cinema.
CREATE UNIQUE INDEX "cinema_staff_user_id_cinema_id_key" ON "cinema_staff"("user_id", "cinema_id");
ALTER TABLE "cinema_staff" ADD CONSTRAINT "cinema_staff_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cinema_staff" ADD CONSTRAINT "cinema_staff_cinema_id_fkey"
  FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cinema_staff" ADD CONSTRAINT "cinema_staff_assigned_by_id_fkey"
  FOREIGN KEY ("assigned_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- MC-5: argon2id hash of a manager's 6-digit approval PIN (NULL = not set).
ALTER TABLE "users" ADD COLUMN "manager_pin_hash" TEXT;

-- MC-7: the cinema an audited action was about (NULL for system-wide actions and older rows).
ALTER TABLE "audit_logs" ADD COLUMN "cinema_id" UUID;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_cinema_id_fkey"
  FOREIGN KEY ("cinema_id") REFERENCES "cinemas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "audit_logs_cinema_id_created_at_idx" ON "audit_logs"("cinema_id", "created_at");

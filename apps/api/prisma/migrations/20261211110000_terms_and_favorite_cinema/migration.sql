-- ROADMAP C.7: when the user agreed to the terms (NULL for accounts made before the checkbox),
-- and the cinema they prefer (default filter of the schedule).
ALTER TABLE "users" ADD COLUMN "terms_accepted_at" TIMESTAMPTZ(3);
ALTER TABLE "users" ADD COLUMN "favorite_cinema_id" UUID;
ALTER TABLE "users"
  ADD CONSTRAINT "users_favorite_cinema_id_fkey" FOREIGN KEY ("favorite_cinema_id")
  REFERENCES "cinemas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "users_favorite_cinema_id_idx" ON "users"("favorite_cinema_id");

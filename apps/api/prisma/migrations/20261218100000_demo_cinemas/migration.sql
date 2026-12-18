-- Demo data (docs/development/demo.md) lives in cinemas of its own: the demo tools make them
-- (codes DEMO-01..), write only there, and customers see them only with DEMO_MODE=true.
--
-- Undo: ALTER TABLE "cinemas" DROP COLUMN "is_demo"; (the clean-up below is not undone)
ALTER TABLE "cinemas" ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false;

-- Clean-up of the demo runs of before 18/12/2026, which wrote into the real cinemas (every cinema
-- so far): their demo branch managers (quanly.<cinema>@demo.local) had been made the cinemas'
-- active managers.
-- 1. Their assignments end.
UPDATE "cinema_managers" cm SET "unassigned_at" = GREATEST(now(), cm."assigned_at")
FROM "users" u
WHERE u."id" = cm."user_id" AND u."email" LIKE '%@demo.local' AND cm."unassigned_at" IS NULL;

-- 2. A cinema left without a manager by that gets back its last manager before the demo, if they
-- are still an unlocked CINEMA_MANAGER in charge of no other cinema. Otherwise `pnpm db:seed`
-- puts the seed's manager back (seedCinemas), or an admin assigns one.
INSERT INTO "cinema_managers" ("id", "cinema_id", "user_id", "assigned_at")
SELECT DISTINCT ON (c."id") gen_random_uuid(), c."id", cm."user_id", now()
FROM "cinemas" c
JOIN "cinema_managers" cm ON cm."cinema_id" = c."id"
JOIN "users" u ON u."id" = cm."user_id"
WHERE NOT EXISTS (
    SELECT 1 FROM "cinema_managers" a WHERE a."cinema_id" = c."id" AND a."unassigned_at" IS NULL)
  AND EXISTS (
    SELECT 1 FROM "cinema_managers" d JOIN "users" du ON du."id" = d."user_id"
    WHERE d."cinema_id" = c."id" AND du."email" LIKE '%@demo.local')
  AND u."email" NOT LIKE '%@demo.local' AND u."role" = 'CINEMA_MANAGER' AND u."locked_at" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "cinema_managers" o WHERE o."user_id" = u."id" AND o."unassigned_at" IS NULL)
ORDER BY c."id", cm."unassigned_at" DESC;

-- 3. The old demo staff (managers, cashiers, door checkers, the ADMIN approvers duyet*@) leave the
-- real cinemas: memberships and room scopes go (their roster lines with them, ON DELETE CASCADE);
-- the accounts stay for the rows they signed, as locked, PIN-less customers. Their orders and
-- tills stay too, for the demo purge (it deletes rows of @demo.local accounts wherever they are).
DELETE FROM "staff_room_scopes" s USING "users" u
WHERE u."id" = s."user_id" AND u."email" LIKE '%@demo.local';
DELETE FROM "cinema_staff" s USING "users" u
WHERE u."id" = s."user_id" AND u."email" LIKE '%@demo.local';
UPDATE "users"
SET "role" = 'USER', "manager_pin_hash" = NULL,
    "locked_at" = COALESCE("locked_at", now()),
    "locked_reason" = COALESCE("locked_reason", 'Tài khoản demo cũ (trước 18/12/2026)')
WHERE "email" LIKE '%@demo.local' AND "role" <> 'USER';

-- Original-language title and wide backdrop image (UI.6, 12/2026, owner-approved). Both
-- nullable, so the previous app version keeps working while this migration is applied
-- (expand step only).

-- AlterTable
ALTER TABLE "movies" ADD COLUMN     "backdrop_key" TEXT,
ADD COLUMN     "original_title" TEXT;

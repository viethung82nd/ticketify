-- ROADMAP C.8: what a sellable item is. A retail drink or snack is a combo of one product with
-- category DRINK or SNACK, so stock, holds and the counter work as they do for any combo.
CREATE TYPE "combo_category" AS ENUM ('COMBO', 'DRINK', 'SNACK');
ALTER TABLE "combos" ADD COLUMN "category" "combo_category" NOT NULL DEFAULT 'COMBO';

-- TMDB catalog import: the TMDB id of an imported movie, NULL for movies entered by hand.
ALTER TABLE "movies" ADD COLUMN "tmdb_id" INTEGER;

CREATE UNIQUE INDEX "movies_tmdb_id_key" ON "movies"("tmdb_id");

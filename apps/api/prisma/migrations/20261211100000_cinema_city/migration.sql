-- ROADMAP C.4: a city per cinema, so the movie page can group showtimes by city then cinema.
ALTER TABLE "cinemas" ADD COLUMN "city" TEXT NOT NULL DEFAULT 'TP. Hồ Chí Minh';

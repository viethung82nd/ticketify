import { Module } from '@nestjs/common';
import {
  AdminGenresController,
  AdminMoviesController,
  AdminUploadsController,
} from './admin-catalog.controller';
import { GenresService } from './genres.service';
import { GenresController, MoviesController } from './movies.controller';
import { MoviesService } from './movies.service';
import { tmdbImportProvider } from './tmdb/tmdb-import.provider';
import { TrendingService } from './trending.service';

/** Catalog: movies, genres, poster uploads (ROADMAP 1.6–1.7) and the trending ranking. */
@Module({
  controllers: [
    MoviesController,
    GenresController,
    AdminMoviesController,
    AdminGenresController,
    AdminUploadsController,
  ],
  providers: [MoviesService, GenresService, TrendingService, tmdbImportProvider],
  exports: [MoviesService],
})
export class MoviesModule {}

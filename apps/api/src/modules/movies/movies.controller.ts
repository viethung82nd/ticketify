import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  type Genre,
  type Movie,
  type Page,
  TRENDING_LIMITS,
  type TrendingMovies,
} from '@ticketify/shared';
import { Public } from '../../common/decorators/public.decorator';
import { ListMoviesQueryDto } from './dto/list-movies-query.dto';
import { TrendingQueryDto } from './dto/trending-query.dto';
import { GenresService } from './genres.service';
import { MoviesService } from './movies.service';
import { TrendingService } from './trending.service';

@ApiTags('movies')
@Public()
@Controller('movies')
export class MoviesController {
  constructor(
    private readonly movies: MoviesService,
    private readonly trendingMovies: TrendingService,
  ) {}

  @Get()
  @ApiOkResponse({
    description:
      '{ items, total, page, pageSize }. pageSize defaults to 12 (max 50); ENDED is hidden ' +
      'unless status=ENDED; newest release first',
  })
  list(@Query() query: ListMoviesQueryDto): Promise<Page<Movie>> {
    return this.movies.listPublic(query);
  }

  /** Declared before `:slug`, which would otherwise match it; the slug is reserved. */
  @Get('trending')
  @ApiOkResponse({
    description:
      '{ window, items: [{ rank, ticketsSold, movie }] }. Tickets of CONFIRMED bookings ' +
      'confirmed in the window (day = 24 h, week = 7 days; VOID tickets and ENDED movies left ' +
      'out), then the newest releases with ticketsSold 0 to fill up to limit. Cached 60 s.',
  })
  trending(@Query() query: TrendingQueryDto): Promise<TrendingMovies> {
    return this.trendingMovies.trending(
      query.window ?? TRENDING_LIMITS.windowDefault,
      query.limit ?? TRENDING_LIMITS.limitDefault,
    );
  }

  @Get(':slug')
  @ApiOkResponse({ description: 'Movie with genres; posterUrl is a presigned GET (1 hour)' })
  @ApiNotFoundResponse({ description: 'MOVIE_NOT_FOUND' })
  detail(@Param('slug') slug: string): Promise<Movie> {
    return this.movies.getBySlug(slug);
  }
}

@ApiTags('movies')
@Public()
@Controller('genres')
export class GenresController {
  constructor(private readonly genres: GenresService) {}

  @Get()
  @ApiOkResponse({ description: 'Every genre, sorted by name' })
  list(): Promise<Genre[]> {
    return this.genres.list();
  }
}

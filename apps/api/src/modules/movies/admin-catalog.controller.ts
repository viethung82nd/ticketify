import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  type AdminGenre,
  type AdminMovie,
  type Genre,
  type Page,
  type PosterUpload,
  Role,
  type TmdbImportReport,
} from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { StorageService } from '../../infra/storage/storage.service';
import { GenreDto } from './dto/genre.dto';
import { ListMoviesQueryDto } from './dto/list-movies-query.dto';
import { CreateMovieDto, SetMovieScheduleDto, UpdateMovieDto } from './dto/movie.dto';
import { BackdropUploadDto, PosterUploadDto } from './dto/poster-upload.dto';
import { TmdbImportDto } from './dto/tmdb-import.dto';
import { runForHttp } from './tmdb/tmdb-import.provider';
import { TmdbImportService } from './tmdb/tmdb-import.service';
import { GenresService } from './genres.service';
import { MoviesService } from './movies.service';

const uuid = new ParseUUIDPipe();

@ApiTags('admin: movies')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/movies')
export class AdminMoviesController {
  constructor(
    private readonly movies: MoviesService,
    private readonly tmdbImport: TmdbImportService,
  ) {}

  @Post('import-tmdb')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Import TMDB now-playing movies (or one by tmdbId) into the catalog',
    description:
      'Catalog only: no showtimes, rooms or prices. Upserts by tmdbId, so a re-run creates no ' +
      'duplicates; an existing movie keeps what an admin set and only gets TMDB facts and empty ' +
      'fields filled. dryRun reads and reports without writing. This product uses the TMDB API ' +
      'but is not endorsed or certified by TMDB.',
  })
  @ApiOkResponse({
    description: 'Report: created / updated / skipped / failed and one row per movie',
  })
  @ApiServiceUnavailableResponse({
    description: 'TMDB_NOT_CONFIGURED (no TMDB_READ_ACCESS_TOKEN) or STORAGE_UNAVAILABLE',
  })
  @ApiBadGatewayResponse({
    description: 'TMDB_UNAVAILABLE: token refused, rate limited or TMDB down',
  })
  importTmdb(@Body() dto: TmdbImportDto): Promise<TmdbImportReport> {
    return runForHttp(this.tmdbImport, () =>
      dto.tmdbId === undefined
        ? this.tmdbImport.importNowPlaying({ dryRun: dto.dryRun, limit: dto.limit })
        : this.tmdbImport.importOne(dto.tmdbId, { dryRun: dto.dryRun }),
    );
  }

  @Get()
  @ApiOkResponse({ description: 'Every status; pageSize defaults to 20 (max 50)' })
  list(@Query() query: ListMoviesQueryDto): Promise<Page<AdminMovie>> {
    return this.movies.listAdmin(query);
  }

  @Get(':id')
  @ApiNotFoundResponse({ description: 'MOVIE_NOT_FOUND' })
  get(@Param('id', uuid) id: string): Promise<AdminMovie> {
    return this.movies.getById(id);
  }

  @Post()
  @ApiCreatedResponse({ description: 'Created; slug generated from the title (-2, -3… on clash)' })
  @ApiUnprocessableEntityResponse({
    description: 'INVALID_GENRES, POSTER_NOT_UPLOADED or BACKDROP_NOT_UPLOADED',
  })
  @ApiServiceUnavailableResponse({ description: 'STORAGE_UNAVAILABLE' })
  create(@Body() dto: CreateMovieDto): Promise<AdminMovie> {
    return this.movies.create(dto);
  }

  @Patch(':id')
  @ApiOkResponse({ description: 'Updated; a replaced poster or backdrop is deleted from storage' })
  @ApiNotFoundResponse({ description: 'MOVIE_NOT_FOUND' })
  @ApiConflictResponse({ description: 'SLUG_TAKEN' })
  @ApiUnprocessableEntityResponse({
    description: 'INVALID_GENRES, POSTER_NOT_UPLOADED or BACKDROP_NOT_UPLOADED',
  })
  @ApiServiceUnavailableResponse({ description: 'STORAGE_UNAVAILABLE' })
  update(@Param('id', uuid) id: string, @Body() dto: UpdateMovieDto): Promise<AdminMovie> {
    return this.movies.update(id, dto);
  }

  /** Open or lock for new showtimes (every path). Existing showtimes and tickets are untouched. */
  @Patch(':id/schedule')
  @ApiOkResponse({ description: 'The movie with its new scheduleOpen; audited when it changed' })
  @ApiNotFoundResponse({ description: 'MOVIE_NOT_FOUND' })
  setSchedule(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: SetMovieScheduleDto,
  ): Promise<AdminMovie> {
    return this.movies.setScheduleOpen(actor.id, id, dto.open);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Deleted with its poster and backdrop' })
  @ApiNotFoundResponse({ description: 'MOVIE_NOT_FOUND' })
  @ApiConflictResponse({ description: 'MOVIE_HAS_SHOWTIMES: set status ENDED instead' })
  remove(@Param('id', uuid) id: string): Promise<void> {
    return this.movies.remove(id);
  }
}

@ApiTags('admin: movies')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/genres')
export class AdminGenresController {
  constructor(private readonly genres: GenresService) {}

  @Get()
  @ApiOkResponse({ description: 'Genres with the number of movies using each' })
  list(): Promise<AdminGenre[]> {
    return this.genres.listAdmin();
  }

  @Post()
  @ApiConflictResponse({ description: 'GENRE_NAME_TAKEN' })
  create(@Body() dto: GenreDto): Promise<Genre> {
    return this.genres.create(dto);
  }

  @Patch(':id')
  @ApiNotFoundResponse({ description: 'GENRE_NOT_FOUND' })
  @ApiConflictResponse({ description: 'GENRE_NAME_TAKEN' })
  rename(@Param('id', uuid) id: string, @Body() dto: GenreDto): Promise<Genre> {
    return this.genres.rename(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNotFoundResponse({ description: 'GENRE_NOT_FOUND' })
  @ApiConflictResponse({ description: 'GENRE_IN_USE' })
  remove(@Param('id', uuid) id: string): Promise<void> {
    return this.genres.remove(id);
  }
}

@ApiTags('admin: movies')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/uploads')
export class AdminUploadsController {
  constructor(private readonly storage: StorageService) {}

  @Post('poster')
  @ApiCreatedResponse({
    description:
      '{ key, uploadUrl, expiresIn }: PUT the file to uploadUrl within 5 minutes with exactly ' +
      'this Content-Type and size, then send key as posterKey',
  })
  presignPoster(@Body() dto: PosterUploadDto): Promise<PosterUpload> {
    return this.storage.presignImageUpload('poster', dto.contentType, dto.sizeBytes);
  }

  @Post('backdrop')
  @ApiCreatedResponse({
    description:
      'Same as the poster upload (up to 5 MB): PUT the file to uploadUrl, then send key as ' +
      'backdropKey',
  })
  presignBackdrop(@Body() dto: BackdropUploadDto): Promise<PosterUpload> {
    return this.storage.presignImageUpload('backdrop', dto.contentType, dto.sizeBytes);
  }
}

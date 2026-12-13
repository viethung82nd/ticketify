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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  type AdminBooking,
  type AdminCinema,
  type AdminRoom,
  type AdminRoomSummary,
  type AdminShowtime,
  type BulkSchedulePlan,
  type BulkScheduleResult,
  type CinemaReport,
  type CreatedShowtime,
  type OccupancyItem,
  type Page,
  type ReassignShowtimeResult,
  Role,
  type SchedulableMovie,
  type ScheduleCopyResult,
  type ShowtimePreview,
} from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { MoviesService } from '../movies/movies.service';
import { AdminBookingsService } from '../reports/admin-bookings.service';
import { DashboardService } from '../reports/dashboard.service';
import { AdminBookingsQueryDto } from '../reports/dto/admin-report.dto';
import { CreateRoomDto, RenameRoomDto, UpdateSeatsDto } from '../rooms/dto/room.dto';
import { RoomsService } from '../rooms/rooms.service';
import {
  AdminShowtimesQueryDto,
  BulkScheduleApplyDto,
  BulkSchedulePreviewDto,
  CopyScheduleDto,
  CreateShowtimeDto,
  PreviewShowtimeQueryDto,
  ReassignShowtimeDto,
  UpdateShowtimeDto,
} from '../showtimes/dto/showtime.dto';
import { ShowtimesService } from '../showtimes/showtimes.service';
import { CinemaAccessGuard } from './cinema-access.guard';
import { CinemasService } from './cinemas.service';
import { CinemaReportQueryDto } from './dto/cinema.dto';

const uuid = new ParseUUIDPipe();

/** The cinemas the caller manages (docs/product/multi-cinema.md). */
@ApiTags('manager: cinemas')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: CINEMA_MANAGER (or ADMIN)' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@Controller('manager/cinemas')
export class ManagerCinemasController {
  constructor(
    private readonly cinemas: CinemasService,
    private readonly movies: MoviesService,
  ) {}

  /** The movie choices of every showtime form: open for scheduling and not ENDED. */
  @Get('schedulable-movies')
  @ApiOkResponse({ description: 'Movies an admin opened for scheduling, not ENDED, by title' })
  schedulableMovies(): Promise<SchedulableMovie[]> {
    return this.movies.listSchedulable();
  }

  @Get()
  @ApiOkResponse({ description: 'Cinemas the caller manages now, any status (none for ADMIN)' })
  list(@CurrentUser() actor: AuthUser): Promise<AdminCinema[]> {
    return this.cinemas.listManagedBy(actor.id);
  }
}

/**
 * Everything a manager runs in one cinema. `CinemaAccessGuard` lets the request through only when
 * the caller manages `:cinemaId` now (404 otherwise); every service call below is then scoped to
 * that cinema, so a room, showtime or booking id of another cinema answers 404 too. Nothing here
 * reads a cinema id from the body or the query.
 */
@ApiTags('manager: cinemas')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: CINEMA_MANAGER (or ADMIN)' })
@ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND: no such cinema, or not yours' })
@Roles(Role.CINEMA_MANAGER, Role.ADMIN)
@UseGuards(CinemaAccessGuard)
@Controller('manager/cinemas/:cinemaId')
export class ManagerCinemaController {
  constructor(
    private readonly cinemas: CinemasService,
    private readonly rooms: RoomsService,
    private readonly showtimes: ShowtimesService,
    private readonly bookings: AdminBookingsService,
    private readonly dashboard: DashboardService,
  ) {}

  @Get()
  @ApiOkResponse({ description: 'The cinema, its status and manager' })
  get(@Param('cinemaId') cinemaId: string): Promise<AdminCinema> {
    return this.cinemas.get(cinemaId);
  }

  // ─── Rooms ───

  @Get('rooms')
  @ApiOkResponse({ description: "The cinema's rooms by name" })
  listRooms(@Param('cinemaId') cinemaId: string): Promise<AdminRoomSummary[]> {
    return this.rooms.list(cinemaId);
  }

  @Post('rooms')
  @ApiOkResponse({ description: 'Room created in this cinema (a cinemaId in the body is ignored)' })
  @ApiConflictResponse({ description: 'ROOM_NAME_TAKEN' })
  createRoom(@Param('cinemaId') cinemaId: string, @Body() dto: CreateRoomDto): Promise<AdminRoom> {
    return this.rooms.create(dto, cinemaId);
  }

  @Get('rooms/:roomId')
  @ApiNotFoundResponse({ description: 'ROOM_NOT_FOUND (also a room of another cinema)' })
  getRoom(
    @Param('cinemaId') cinemaId: string,
    @Param('roomId', uuid) roomId: string,
  ): Promise<AdminRoom> {
    return this.rooms.get(roomId, cinemaId);
  }

  @Patch('rooms/:roomId')
  @ApiNotFoundResponse({ description: 'ROOM_NOT_FOUND (also a room of another cinema)' })
  @ApiConflictResponse({ description: 'ROOM_NAME_TAKEN' })
  renameRoom(
    @Param('cinemaId') cinemaId: string,
    @Param('roomId', uuid) roomId: string,
    @Body() dto: RenameRoomDto,
  ): Promise<AdminRoom> {
    return this.rooms.rename(roomId, dto, cinemaId);
  }

  @Delete('rooms/:roomId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNotFoundResponse({ description: 'ROOM_NOT_FOUND (also a room of another cinema)' })
  @ApiConflictResponse({ description: 'ROOM_HAS_SHOWTIMES' })
  removeRoom(
    @Param('cinemaId') cinemaId: string,
    @Param('roomId', uuid) roomId: string,
  ): Promise<void> {
    return this.rooms.remove(roomId, cinemaId);
  }

  @Patch('rooms/:roomId/seats')
  @ApiNotFoundResponse({ description: 'ROOM_NOT_FOUND (also a room of another cinema)' })
  @ApiUnprocessableEntityResponse({
    description: 'Seat layout rules, as PATCH /admin/rooms/:id/seats',
  })
  updateSeats(
    @Param('cinemaId') cinemaId: string,
    @Param('roomId', uuid) roomId: string,
    @Body() dto: UpdateSeatsDto,
  ): Promise<AdminRoom> {
    return this.rooms.updateSeats(roomId, dto, cinemaId);
  }

  // ─── Showtimes ───

  @Get('showtimes')
  @ApiOkResponse({ description: "The cinema's showtimes starting that cinema day, any status" })
  listShowtimes(
    @Param('cinemaId') cinemaId: string,
    @Query() query: AdminShowtimesQueryDto,
  ): Promise<AdminShowtime[]> {
    return this.showtimes.listByDate(query.date, cinemaId);
  }

  /** UC-M02: occupancy of the day's showtimes, with an additional-showtime proposal when > 80 %. */
  @Get('showtimes/occupancy')
  occupancy(
    @Param('cinemaId') cinemaId: string,
    @Query() query: AdminShowtimesQueryDto,
  ): Promise<OccupancyItem[]> {
    return this.showtimes.occupancy(cinemaId, query.date);
  }

  /** UC-M02: move a showtime to another room of the cinema (booked seats mapped by label). */
  @Post('showtimes/:showtimeId/reassign')
  @HttpCode(HttpStatus.OK)
  @ApiConflictResponse({
    description:
      'ROOM_INCOMPATIBLE (format, missing label or seat type), SHOWTIME_OVERLAP, SHOWTIME_STARTED',
  })
  @ApiUnprocessableEntityResponse({ description: 'ROOM_NOT_ACTIVE, ROOM_INCOMPATIBLE (same room)' })
  reassign(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('showtimeId', uuid) showtimeId: string,
    @Body() dto: ReassignShowtimeDto,
  ): Promise<ReassignShowtimeResult> {
    return this.showtimes.reassign(showtimeId, cinemaId, dto.roomId, actor.id);
  }

  @Get('showtimes/preview')
  @ApiNotFoundResponse({ description: 'MOVIE_NOT_FOUND, ROOM_NOT_FOUND (also another cinema)' })
  previewShowtime(
    @Param('cinemaId') cinemaId: string,
    @Query() query: PreviewShowtimeQueryDto,
  ): Promise<ShowtimePreview> {
    return this.showtimes.preview(query, cinemaId);
  }

  @Post('showtimes')
  @ApiNotFoundResponse({ description: 'MOVIE_NOT_FOUND, ROOM_NOT_FOUND (also another cinema)' })
  @ApiConflictResponse({ description: 'SHOWTIME_OVERLAP (details.suggestedStartsAt)' })
  @ApiUnprocessableEntityResponse({
    description: 'MOVIE_ENDED, ROOM_NOT_ACTIVE, OUTSIDE_RELEASE_WINDOW',
  })
  createShowtime(
    @Param('cinemaId') cinemaId: string,
    @Body() dto: CreateShowtimeDto,
  ): Promise<CreatedShowtime> {
    return this.showtimes.create(dto, cinemaId);
  }

  /** UC-M01 3a: copy one day's schedule to other days, checked as a batch first. */
  @Post('showtimes/copy')
  @HttpCode(HttpStatus.OK)
  @ApiConflictResponse({ description: 'SCHEDULE_COPY_CONFLICTS (nothing created)' })
  copySchedule(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Body() dto: CopyScheduleDto,
  ): Promise<ScheduleCopyResult> {
    return this.showtimes.copy(cinemaId, dto, actor.id);
  }

  /** Simple scheduling: the showtimes the bulk form would create, problems marked, nothing written. */
  @Post('showtimes/bulk/preview')
  @HttpCode(HttpStatus.OK)
  @ApiNotFoundResponse({ description: 'MOVIE_NOT_FOUND, ROOM_NOT_FOUND (also another cinema)' })
  @ApiUnprocessableEntityResponse({ description: 'MOVIE_LOCKED, MOVIE_ENDED' })
  bulkPreview(
    @Param('cinemaId') cinemaId: string,
    @Body() dto: BulkSchedulePreviewDto,
  ): Promise<BulkSchedulePlan> {
    return this.showtimes.bulkPreview(cinemaId, dto);
  }

  /** Simple scheduling: create the (edited) preview, all or nothing. */
  @Post('showtimes/bulk')
  @ApiNotFoundResponse({ description: 'MOVIE_NOT_FOUND, ROOM_NOT_FOUND (also another cinema)' })
  @ApiConflictResponse({ description: 'BULK_SCHEDULE_CONFLICTS (details.items; nothing created)' })
  @ApiUnprocessableEntityResponse({ description: 'MOVIE_LOCKED, MOVIE_ENDED' })
  bulkApply(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Body() dto: BulkScheduleApplyDto,
  ): Promise<BulkScheduleResult> {
    return this.showtimes.bulkApply(cinemaId, dto, actor.id);
  }

  /** UC-M01 5b: move or change the audio of a showtime with no booking (prices locked again). */
  @Patch('showtimes/:showtimeId')
  @ApiNotFoundResponse({ description: 'SHOWTIME_NOT_FOUND (also a showtime of another cinema)' })
  @ApiConflictResponse({ description: 'SHOWTIME_HAS_BOOKINGS, SHOWTIME_STARTED, SHOWTIME_OVERLAP' })
  updateShowtime(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('showtimeId', uuid) showtimeId: string,
    @Body() dto: UpdateShowtimeDto,
  ): Promise<AdminShowtime> {
    return this.showtimes.update(showtimeId, dto, cinemaId, actor.id);
  }

  @Post('showtimes/:showtimeId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiNotFoundResponse({ description: 'SHOWTIME_NOT_FOUND (also a showtime of another cinema)' })
  @ApiConflictResponse({ description: 'SHOWTIME_STARTED, SHOWTIME_HAS_BOOKINGS' })
  cancelShowtime(
    @CurrentUser() actor: AuthUser,
    @Param('cinemaId') cinemaId: string,
    @Param('showtimeId', uuid) showtimeId: string,
  ): Promise<AdminShowtime> {
    return this.showtimes.cancel(showtimeId, cinemaId, actor.id);
  }

  // ─── Bookings and report ───

  @Get('bookings')
  @ApiOkResponse({ description: "Bookings of the cinema's showtimes, newest first" })
  listBookings(
    @Param('cinemaId') cinemaId: string,
    @Query() query: AdminBookingsQueryDto,
  ): Promise<Page<AdminBooking>> {
    // The path decides the cinema; a cinemaId in the query is overridden, never trusted.
    return this.bookings.list({ ...query, cinemaId });
  }

  @Get('reports')
  @ApiOkResponse({ description: 'Bookings, revenue, showtimes and occupancy over cinema days' })
  report(
    @Param('cinemaId') cinemaId: string,
    @Query() query: CinemaReportQueryDto,
  ): Promise<CinemaReport> {
    return this.dashboard.cinemaReport(cinemaId, query);
  }
}

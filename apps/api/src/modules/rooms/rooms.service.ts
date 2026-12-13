import { type HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  type AdminRoom,
  type AdminRoomSummary,
  CinemaErrorCode,
  planSeatChanges,
  RoomErrorCode,
  type RoomLock,
  type SeatPlan,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { Prisma } from '../../generated/prisma/client';
import { ClockService } from '../../infra/clock/clock.service';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import type { CreateRoomDto, RenameRoomDto, UpdateSeatsDto } from './dto/room.dto';
import {
  SEAT_ORDER,
  SEAT_SELECT,
  toAdminRoom,
  toRoomSummary,
  type RoomSummaryRow,
} from './room-view';
import { buildSeatGrid } from './seat-grid';

type Db = Prisma.TransactionClient | PrismaService;

/** "Phòng 2" before "Phòng 10", and Vietnamese letter order (Đ after D). */
const byName = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

const roomNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, RoomErrorCode.ROOM_NOT_FOUND, 'Room not found');

const nameTaken = () =>
  apiException(HttpStatus.CONFLICT, RoomErrorCode.ROOM_NAME_TAKEN, 'Room name already in use', {
    field: 'name',
  });

const cinemaRequired = () =>
  apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    CinemaErrorCode.CINEMA_REQUIRED,
    'Choose an existing cinema for the room',
    { field: 'cinemaId' },
  );

const hasShowtimes = (showtimeCount?: number) =>
  apiException(
    HttpStatus.CONFLICT,
    RoomErrorCode.ROOM_HAS_SHOWTIMES,
    'Room has showtimes and cannot be deleted',
    showtimeCount === undefined ? undefined : { showtimeCount },
  );

function seatPlanError(plan: Exclude<SeatPlan, { ok: true }>): HttpException {
  if (plan.code === 'INVALID_CHANGES') {
    return apiException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      RoomErrorCode.INVALID_CHANGES,
      'Each seat may appear only once in a batch',
      { seatIds: plan.seatIds },
    );
  }
  if (plan.code === 'SEAT_NOT_FOUND') {
    return apiException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      RoomErrorCode.SEAT_NOT_FOUND,
      'Some seats do not belong to this room',
      { seatIds: plan.seatIds },
    );
  }
  return apiException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    plan.code,
    plan.code === RoomErrorCode.INVALID_COUPLE
      ? 'Couple seats must be two adjacent COUPLE seats in the same row, each in exactly one pair'
      : 'Both seats of a couple pair must be switched on or off together',
    { violations: plan.violations },
  );
}

/**
 * Rooms and their seat grids (ROADMAP 1.9).
 *
 * Every method takes an optional `cinemaId` (docs/product/multi-cinema.md): the manager routes pass the
 * cinema from their path, and a room of another cinema is then answered 404 ROOM_NOT_FOUND like
 * a missing one. The admin routes pass none and see every room. A room never changes cinema.
 *
 * Seat layout and showtimes (UC-A02): each showtime copies the layout into its ShowtimeSeat
 * rows (type, pair, price) when it is created, and the seat map, the couple rule of a hold and
 * the tickets read that copy. So the layout can be edited at any time; showtimes already created
 * keep the layout they were sold with, and only showtimes created afterwards use the new one.
 * `lock` in the view still reports those showtimes so the editor can say so.
 */
@Injectable()
export class RoomsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async list(cinemaId?: string): Promise<AdminRoomSummary[]> {
    const rows = await this.prisma.$queryRaw<RoomSummaryRow[]>`
      SELECT r.id, r.name, r.rows, r.cols, r.format::text AS format, r.status::text AS status, r.status_reason, r.status_until,
             r.created_at, r.updated_at,
             c.id AS cinema_id, c.code AS cinema_code, c.name AS cinema_name,
             count(s.id)::int AS seat_count,
             (count(s.id) FILTER (WHERE s.is_active))::int AS active_seat_count
      FROM rooms r
      JOIN cinemas c ON c.id = r.cinema_id
      LEFT JOIN seats s ON s.room_id = r.id
      WHERE ${cinemaId ?? null}::uuid IS NULL OR r.cinema_id = ${cinemaId ?? null}::uuid
      GROUP BY r.id, c.id`;
    return rows
      .map(toRoomSummary)
      .sort(
        (a, b) => byName.compare(a.cinema.name, b.cinema.name) || byName.compare(a.name, b.name),
      );
  }

  async get(id: string, cinemaId?: string): Promise<AdminRoom> {
    const room = await this.prisma.room.findFirst({
      where: { id, cinemaId },
      include: {
        cinema: { select: { id: true, code: true, name: true } },
        seats: { select: SEAT_SELECT, orderBy: SEAT_ORDER },
      },
    });
    if (!room) throw roomNotFound();
    return toAdminRoom(room, room.seats, await this.lockOf(this.prisma, id));
  }

  /**
   * In `cinemaId` (the manager's path, or the body of the admin route). An admin may leave it out
   * only while there is a single cinema, so clients from before 12/2026 keep working.
   */
  async create(dto: CreateRoomDto, cinemaId = dto.cinemaId): Promise<AdminRoom> {
    const targetCinema = cinemaId ?? (await this.onlyCinema());
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        const room = await tx.room.create({
          data: {
            cinemaId: targetCinema,
            name: dto.name,
            rows: dto.rows,
            cols: dto.cols,
            format: dto.format,
          },
        });
        await tx.seat.createMany({
          data: buildSeatGrid(dto.rows, dto.cols).map((seat) => ({ roomId: room.id, ...seat })),
        });
        return room.id;
      });
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) throw nameTaken();
      // rooms.cinema_id references cinemas: an unknown cinemaId of the admin body.
      if (isPrismaError(error, PrismaErrorCode.foreignKeyViolation)) throw cinemaRequired();
      throw error;
    }
    return this.get(id);
  }

  async rename(id: string, dto: RenameRoomDto, cinemaId?: string): Promise<AdminRoom> {
    try {
      await this.prisma.room.update({
        where: { id, cinemaId },
        data: { name: dto.name, format: dto.format },
      });
    } catch (error) {
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) throw nameTaken();
      if (isPrismaError(error, PrismaErrorCode.recordNotFound)) throw roomNotFound();
      throw error;
    }
    return this.get(id);
  }

  /** Only a room that never had a showtime (any status): showtimes keep pointing at it. */
  async remove(id: string, cinemaId?: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        // Inserting a showtime takes a key-share lock on the room (FK check), which conflicts
        // with FOR UPDATE: a concurrent insert is either counted below or waits and then fails.
        await this.lockRoom(tx, id, cinemaId);
        const showtimeCount = await tx.showtime.count({ where: { roomId: id } });
        if (showtimeCount > 0) throw hasShowtimes(showtimeCount);
        await tx.room.delete({ where: { id } }); // seats cascade
      });
    } catch (error) {
      // showtimes.room_id is ON DELETE RESTRICT: the database is the last line of defence.
      if (isPrismaError(error, PrismaErrorCode.foreignKeyViolation)) throw hasShowtimes();
      throw error;
    }
  }

  /**
   * Applies a batch of seat changes all-or-nothing and returns the room's new grid.
   *
   * The room row is locked FOR UPDATE first, so concurrent batches on one room run one after
   * the other and each validates against the layout the previous one committed (never a stale
   * read). The rules are checked on the whole room (`planSeatChanges`), not just on the seats
   * in the batch.
   */
  async updateSeats(id: string, dto: UpdateSeatsDto, cinemaId?: string): Promise<AdminRoom> {
    await this.prisma.$transaction(async (tx) => {
      // FOR UPDATE on the room: a showtime being created for this room (FOR NO KEY UPDATE on it)
      // copies either the whole old layout or the whole new one, never a mix.
      await this.lockRoom(tx, id, cinemaId);

      const seats = await tx.seat.findMany({
        where: { roomId: id },
        select: SEAT_SELECT,
        orderBy: SEAT_ORDER,
      });
      const plan = planSeatChanges(seats, dto.changes);
      if (!plan.ok) throw seatPlanError(plan);
      await this.writeSeats(tx, id, plan.changed);
    });
    return this.get(id);
  }

  // ─── Helpers ───

  private async lockRoom(tx: Prisma.TransactionClient, id: string, cinemaId?: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM rooms
      WHERE id = ${id}::uuid
        AND (${cinemaId ?? null}::uuid IS NULL OR cinema_id = ${cinemaId ?? null}::uuid)
      FOR UPDATE`;
    if (rows.length === 0) throw roomNotFound();
  }

  /** The cinema of a create without one: only unambiguous while there is a single cinema. */
  private async onlyCinema(): Promise<string> {
    const cinemas = await this.prisma.cinema.findMany({ select: { id: true }, take: 2 });
    if (cinemas.length !== 1) throw cinemaRequired();
    return cinemas[0]!.id;
  }

  /** Upcoming or running showtimes that freeze the layout, or `null` when there are none. */
  private async lockOf(db: Db, roomId: string): Promise<RoomLock | null> {
    const active = await db.showtime.aggregate({
      where: { roomId, status: 'SCHEDULED', endsAt: { gt: this.clock.now() } },
      _count: { _all: true },
      _max: { endsAt: true },
    });
    const until = active._max.endsAt;
    return active._count._all > 0 && until
      ? { activeShowtimeCount: active._count._all, until: until.toISOString() }
      : null;
  }

  /** One UPDATE for the whole batch (up to ~1000 seats with implicit partner changes). */
  private async writeSeats(
    tx: Prisma.TransactionClient,
    roomId: string,
    seats: { id: string; type: string; isActive: boolean; coupleGroup: number | null }[],
  ): Promise<void> {
    if (seats.length === 0) return;
    const values = Prisma.join(
      seats.map(
        (seat) =>
          Prisma.sql`(${seat.id}::uuid, ${seat.type}::seat_type, ${seat.isActive}::boolean, ${seat.coupleGroup}::int)`,
      ),
    );
    const updated = await tx.$executeRaw`
      UPDATE seats AS s
      SET type = v.type, is_active = v.is_active, couple_group = v.couple_group,
          updated_at = ${this.clock.now()}
      FROM (VALUES ${values}) AS v(id, type, is_active, couple_group)
      WHERE s.id = v.id AND s.room_id = ${roomId}::uuid`;
    // The room is locked and seats are only deleted with their room, so this cannot happen.
    if (updated !== seats.length) {
      throw new Error(`Seat update touched ${updated} rows, expected ${seats.length}`);
    }
  }
}

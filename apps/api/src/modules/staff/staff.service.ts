import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AdminShowtime,
  type CheckInProgress,
  ShowtimeErrorCode,
  ShowtimeStatus,
  type StaffScope,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { assertRoomInScope, roomsInScope, type ScopedActor } from '../../common/room-scope';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ShowtimesService } from '../showtimes/showtimes.service';

const byName = new Intl.Collator('vi', { numeric: true });

/** What the staff area shows before any sale or scan: the staff member's rooms and showtimes. */
@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ShowtimesService,
  ) {}

  async scope(actor: ScopedActor): Promise<StaffScope> {
    const ids = await roomsInScope(this.prisma, actor);
    const rooms = await this.prisma.room.findMany({
      where: ids === 'ALL' ? {} : { id: { in: ids } },
      select: { id: true, name: true, cinemaId: true },
    });
    return {
      allRooms: ids === 'ALL',
      rooms: rooms.sort((a, b) => byName.compare(a.name, b.name)),
    };
  }

  /** Scheduled showtimes starting on `date` (cinema time zone) in the actor's rooms. */
  async showtimes(actor: ScopedActor, date?: string): Promise<AdminShowtime[]> {
    const [ids, all] = await Promise.all([
      roomsInScope(this.prisma, actor),
      this.schedule.listByDate(date),
    ]);
    return all.filter(
      (showtime) =>
        showtime.status === ShowtimeStatus.SCHEDULED &&
        (ids === 'ALL' || ids.includes(showtime.room.id)),
    );
  }

  /** Tickets of one showtime gone in so far (UC-S05), for the door's progress bar. */
  async checkInProgress(actor: ScopedActor, showtimeId: string): Promise<CheckInProgress> {
    const showtime = await this.prisma.showtime.findUnique({
      where: { id: showtimeId },
      select: { roomId: true },
    });
    if (!showtime) {
      throw apiException(
        HttpStatus.NOT_FOUND,
        ShowtimeErrorCode.SHOWTIME_NOT_FOUND,
        'No such showtime',
      );
    }
    await assertRoomInScope(this.prisma, actor, showtime.roomId);
    const [counts] = await this.prisma.$queryRaw<{ tickets: number; checked_in: number }[]>`
      SELECT count(*)::int AS tickets,
             count(*) FILTER (WHERE status = 'CHECKED_IN')::int AS checked_in
      FROM tickets WHERE showtime_id = ${showtimeId}::uuid AND status <> 'VOID'`;
    return { tickets: counts!.tickets, checkedIn: counts!.checked_in };
  }
}

import { Injectable } from '@nestjs/common';
import { type AdminShowtime, ShowtimeStatus, type StaffScope } from '@ticketify/shared';
import { roomsInScope, type ScopedActor } from '../../common/room-scope';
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
      select: { id: true, name: true },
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
}

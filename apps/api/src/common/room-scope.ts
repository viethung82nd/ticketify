import { HttpStatus } from '@nestjs/common';
import { AdminUserErrorCode, Role, SCOPED_ROLES } from '@ticketify/shared';
import type { Prisma } from '../generated/prisma/client';
import { apiException } from './errors/api-error';

type Db = Pick<Prisma.TransactionClient, 'staffRoomScope' | 'room'>;

/** Who is acting, as far as room scopes go. */
export interface ScopedActor {
  id: string;
  role: Role;
}

/** Rooms of the cinemas the user manages right now (an active `cinema_managers` row). */
const managedRooms = (userId: string) => ({
  cinema: { managers: { some: { userId, unassignedAt: null } } },
});

/**
 * The rooms a member of staff works in: the rooms of their cinemas for a CINEMA_MANAGER
 * (docs/MULTI_CINEMA.md), their `staff_room_scopes` for POS_STAFF and TICKET_CHECKER, `'ALL'` for
 * everyone else (ADMIN, the legacy STAFF).
 */
export async function roomsInScope(db: Db, actor: ScopedActor): Promise<string[] | 'ALL'> {
  if (actor.role === Role.CINEMA_MANAGER) {
    const rooms = await db.room.findMany({ where: managedRooms(actor.id), select: { id: true } });
    return rooms.map((room) => room.id);
  }
  if (!SCOPED_ROLES.includes(actor.role)) return 'ALL';
  const rows = await db.staffRoomScope.findMany({
    where: { userId: actor.id },
    select: { roomId: true },
  });
  return rows.map((row) => row.roomId);
}

/** `403 ROOM_OUT_OF_SCOPE` unless the actor may work in this room. */
export async function assertRoomInScope(db: Db, actor: ScopedActor, roomId: string): Promise<void> {
  let inScope: boolean;
  if (actor.role === Role.CINEMA_MANAGER) {
    inScope = (await db.room.count({ where: { id: roomId, ...managedRooms(actor.id) } })) > 0;
  } else if (SCOPED_ROLES.includes(actor.role)) {
    inScope =
      (await db.staffRoomScope.findUnique({
        where: { userId_roomId: { userId: actor.id, roomId } },
        select: { roomId: true },
      })) !== null;
  } else {
    return;
  }
  if (!inScope) {
    throw apiException(
      HttpStatus.FORBIDDEN,
      AdminUserErrorCode.ROOM_OUT_OF_SCOPE,
      'This room is outside your scope',
    );
  }
}

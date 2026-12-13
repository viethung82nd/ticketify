import { HttpStatus } from '@nestjs/common';
import { AdminUserErrorCode, Role, SCOPED_ROLES } from '@ticketify/shared';
import type { Prisma } from '../generated/prisma/client';
import { apiException } from './errors/api-error';

type Db = Pick<Prisma.TransactionClient, 'room'>;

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
 * Rooms of a POS_STAFF: every room of the cinema they work for (`cinema_staff`, MC-3), rooms
 * added later included; the counter serves the whole cinema (docs/product/staff.md, S14).
 * Rooms of a TICKET_CHECKER: the rooms picked for them in `staff_room_scopes` (UC-A08), or, with
 * none picked, every room of their cinema.
 */
const staffRooms = ({ id: userId, role }: ScopedActor) =>
  role === Role.POS_STAFF
    ? { cinema: { staff: { some: { userId } } } }
    : {
        OR: [
          { staffScopes: { some: { userId } } },
          { cinema: { staff: { some: { userId, user: { roomScopes: { none: {} } } } } } },
        ],
      };

/**
 * The rooms a member of staff works in: the rooms of their cinemas for a CINEMA_MANAGER
 * (docs/product/multi-cinema.md), `staffRooms` for POS_STAFF and TICKET_CHECKER, `'ALL'` for everyone
 * else (ADMIN, the legacy STAFF).
 */
export async function roomsInScope(db: Db, actor: ScopedActor): Promise<string[] | 'ALL'> {
  if (actor.role === Role.CINEMA_MANAGER) {
    const rooms = await db.room.findMany({ where: managedRooms(actor.id), select: { id: true } });
    return rooms.map((room) => room.id);
  }
  if (!SCOPED_ROLES.includes(actor.role)) return 'ALL';
  const rooms = await db.room.findMany({ where: staffRooms(actor), select: { id: true } });
  return rooms.map((room) => room.id);
}

/** `403 ROOM_OUT_OF_SCOPE` unless the actor may work in this room. */
export async function assertRoomInScope(db: Db, actor: ScopedActor, roomId: string): Promise<void> {
  let inScope: boolean;
  if (actor.role === Role.CINEMA_MANAGER) {
    inScope = (await db.room.count({ where: { id: roomId, ...managedRooms(actor.id) } })) > 0;
  } else if (SCOPED_ROLES.includes(actor.role)) {
    inScope = (await db.room.count({ where: { id: roomId, ...staffRooms(actor) } })) > 0;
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

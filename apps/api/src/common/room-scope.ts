import { HttpStatus } from '@nestjs/common';
import { AdminUserErrorCode, type Role, SCOPED_ROLES } from '@ticketify/shared';
import type { Prisma } from '../generated/prisma/client';
import { apiException } from './errors/api-error';

type Db = Pick<Prisma.TransactionClient, 'staffRoomScope'>;

/** Who is acting, as far as room scopes go. */
export interface ScopedActor {
  id: string;
  role: Role;
}

/**
 * The rooms a member of staff works in (D1: one cinema, scope by room): their `staff_room_scopes`
 * for a scoped role, `'ALL'` for everyone else (ADMIN, the legacy STAFF).
 */
export async function roomsInScope(db: Db, actor: ScopedActor): Promise<string[] | 'ALL'> {
  if (!SCOPED_ROLES.includes(actor.role)) return 'ALL';
  const rows = await db.staffRoomScope.findMany({
    where: { userId: actor.id },
    select: { roomId: true },
  });
  return rows.map((row) => row.roomId);
}

/** `403 ROOM_OUT_OF_SCOPE` unless the actor may work in this room. */
export async function assertRoomInScope(db: Db, actor: ScopedActor, roomId: string): Promise<void> {
  if (!SCOPED_ROLES.includes(actor.role)) return;
  const scope = await db.staffRoomScope.findUnique({
    where: { userId_roomId: { userId: actor.id, roomId } },
    select: { roomId: true },
  });
  if (!scope) {
    throw apiException(
      HttpStatus.FORBIDDEN,
      AdminUserErrorCode.ROOM_OUT_OF_SCOPE,
      'This room is outside your scope',
    );
  }
}

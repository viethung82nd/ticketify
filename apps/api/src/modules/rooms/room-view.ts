import type { AdminRoom, AdminRoomSummary, AdminSeat, RoomLock } from '@ticketify/shared';
import type { Prisma, Room } from '../../generated/prisma/client';
import type { RoomFormat, RoomStatus } from '@ticketify/shared';

export const SEAT_SELECT = {
  id: true,
  row: true,
  number: true,
  type: true,
  isActive: true,
  coupleGroup: true,
} satisfies Prisma.SeatSelect;

/** Front row first, then left to right. Row labels are single letters, so text order works. */
export const SEAT_ORDER = [
  { row: 'asc' },
  { number: 'asc' },
] satisfies Prisma.SeatOrderByWithRelationInput[];

/** Row of the `GET /admin/rooms` aggregate query. */
export interface RoomSummaryRow {
  id: string;
  cinema_id: string;
  cinema_code: string;
  cinema_name: string;
  name: string;
  rows: number;
  cols: number;
  format: RoomFormat;
  status: RoomStatus;
  status_reason: string | null;
  status_until: Date | null;
  created_at: Date;
  updated_at: Date;
  seat_count: number;
  active_seat_count: number;
}

export const toRoomSummary = (row: RoomSummaryRow): AdminRoomSummary => ({
  id: row.id,
  cinema: { id: row.cinema_id, code: row.cinema_code, name: row.cinema_name },
  name: row.name,
  rows: row.rows,
  cols: row.cols,
  format: row.format,
  status: row.status,
  statusReason: row.status_reason,
  statusUntil: row.status_until?.toISOString() ?? null,
  seatCount: row.seat_count,
  activeSeatCount: row.active_seat_count,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

export const toAdminRoom = (
  room: Room & { cinema: { id: string; code: string; name: string } },
  seats: AdminSeat[],
  lock: RoomLock | null,
): AdminRoom => ({
  id: room.id,
  cinema: { id: room.cinema.id, code: room.cinema.code, name: room.cinema.name },
  name: room.name,
  rows: room.rows,
  cols: room.cols,
  format: room.format,
  status: room.status,
  statusReason: room.statusReason,
  statusUntil: room.statusUntil?.toISOString() ?? null,
  lock,
  seats,
  createdAt: room.createdAt.toISOString(),
  updatedAt: room.updatedAt.toISOString(),
});

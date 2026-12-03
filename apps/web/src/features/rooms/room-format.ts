import { RoomFormat } from '@ticketify/shared';

/** Shown names of the projection formats (UC-A06 prices by them). */
export const ROOM_FORMAT_LABELS: Record<RoomFormat, string> = {
  [RoomFormat.F2D]: '2D',
  [RoomFormat.F3D]: '3D',
  [RoomFormat.IMAX]: 'IMAX',
  [RoomFormat.F4DX]: '4DX',
};

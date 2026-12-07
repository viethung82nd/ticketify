import type { ShowtimeListItem } from '@ticketify/shared';

/**
 * Showtimes by room, labelled "cinema · room" (room names repeat across cinemas), rooms and times
 * in the order given (the API sorts by start).
 */
export function groupByRoom(showtimes: ShowtimeListItem[]): [string, ShowtimeListItem[]][] {
  const rooms = new Map<string, ShowtimeListItem[]>();
  for (const showtime of showtimes) {
    const label = roomLabel(showtime);
    rooms.set(label, [...(rooms.get(label) ?? []), showtime]);
  }
  return [...rooms];
}

export const roomLabel = (showtime: ShowtimeListItem) =>
  `${showtime.cinema.name} · ${showtime.room.name}`;
